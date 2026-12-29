// Deleting games, abandoned-game cleanup and account data, driven through the REAL
// FirebaseGameManager against the emulator. Runs via `npm run test:emulator`.

import { beforeAll, afterEach, describe, it, expect } from 'vitest'
import { signOut } from 'firebase/auth'
import { createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth'
import { ref, get, set, update } from 'firebase/database'
import { getFirebaseAuth, getFirebaseDatabase } from '../../src/lib/firebase'
import { onAuthStateChange, getCurrentUser, searchUsers } from '../../src/lib/auth'
import { acceptInvitation } from '../../src/lib/invitations'
import { FirebaseGameManager } from '../../src/lib/firebaseGameState'

// Emulator files run in parallel. These tests delete everything an account has, so they use accounts of
// their own (@deletion.test): another file's alice@test.dev may be creating games at the same moment.
const PW = 'password123'

async function waitUntil(pred: () => boolean, ms = 4000): Promise<void> {
  const start = Date.now()
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error('waitUntil timed out')
    await new Promise(r => setTimeout(r, 25))
  }
}

async function signIn(email: string): Promise<string> {
  const auth = getFirebaseAuth()!
  await signOut(auth).catch(() => {})
  let uid: string
  try {
    uid = (await createUserWithEmailAndPassword(auth, email, PW)).user.uid
  } catch {
    uid = (await signInWithEmailAndPassword(auth, email, PW)).user.uid
  }
  await waitUntil(() => getCurrentUser()?.uid === uid)
  return uid
}

const flush = () => new Promise(r => setTimeout(r, 500))

const SEATED = (uids: string[]) => [
  { userId: uids[0]!, username: 'alice', displayName: 'Alice', isAuthenticated: true, position: 0 },
  { userId: uids[1]!, username: 'bob', displayName: 'Bob', isAuthenticated: true, position: 1 },
  { userId: uids[2]!, username: 'carol', displayName: 'Carol', isAuthenticated: true, position: 2 },
  { userId: uids[3]!, username: 'dave', displayName: 'Dave', isAuthenticated: true, position: 3 },
]

beforeAll(() => {
  onAuthStateChange(() => {})
})

afterEach(async () => {
  localStorage.removeItem('pepperDeviceId')
  localStorage.removeItem('currentGame')
  await signOut(getFirebaseAuth()!).catch(() => {})
})

// Create a COMPLETED Firebase game as Alice (seated seat 0, the host/creator). isGameComplete()
// reads state.scores, so we can mark completion by setting scores directly, then sync.
async function completedGame(): Promise<{ gm: FirebaseGameManager; gameId: string }> {
  const alice = await signIn('alice@deletion.test')
  const bob = await signIn('bob@deletion.test')
  const carol = await signIn('carol@deletion.test')
  const dave = await signIn('dave@deletion.test')
  await signIn('alice@deletion.test')
  const gm = new FirebaseGameManager(['Alice', 'Bob', 'Carol', 'Dave'], ['We', 'They'])
  await gm.createFirebaseGame(SEATED([alice, bob, carol, dave]), alice)
  const gameId = gm.getGameId()!
  gm.state.hands = ['12PCP0']
  gm.state.scores = [42, 10] // team 0 (We) wins
  await gm.forceSyncToFirebase()
  await flush()
  expect(gm.isGameComplete()).toBe(true)
  return { gm, gameId }
}

const node = async (path: string) => (await get(ref(getFirebaseDatabase()!, path))).val()

const db = () => getFirebaseDatabase()!

describe('deleteGame', () => {
  it('lets any player delete a game for everyone, and tells devices that have it open', async () => {
    const { gameId } = await completedGame()
    const alice = getCurrentUser()!.uid
    const bob = await signIn('bob@deletion.test')
    await acceptInvitation(gameId)
    const open = (await FirebaseGameManager.loadFirebaseGame(gameId))!
    let told = 0
    open.setGameDeletedCallback(() => { told++ })
    await flush()
    localStorage.setItem('currentGame', JSON.stringify({ firebaseGameId: gameId }))

    expect(await FirebaseGameManager.deleteGame(gameId)).toBe(true)
    await flush()
    expect(await node(`games/${gameId}`)).toBeNull()
    expect(await node(`userGames/${bob}/${gameId}`)).toBeNull()
    expect(localStorage.getItem('currentGame')).toBeNull()
    expect(told).toBe(1)
    await signIn('alice@deletion.test')
    expect(await node(`userGames/${alice}/${gameId}`)).toBeNull()
    const carol = await signIn('carol@deletion.test')
    expect(await node(`invitations/${carol}/${gameId}`)).toBeNull()
    open.destroy()
  })

  it('changes nothing when refused', async () => {
    const { gameId } = await completedGame()
    const alice = getCurrentUser()!.uid
    await signIn('zed@deletion.test')
    expect(await FirebaseGameManager.deleteGame(gameId)).toBe(false)
    await signIn('alice@deletion.test')
    expect(await node(`games/${gameId}/metadata/createdBy`)).toBe(alice)
    expect(await node(`userGames/${alice}/${gameId}`)).toBe(true)
  })

  it('takes the game out of its series', async () => {
    const { gameId } = await completedGame()
    await set(ref(db(), 'series/s1'), { currentGameId: gameId, gameIds: ['earlier', gameId] })
    await set(ref(db(), `games/${gameId}/metadata/seriesId`), 's1')
    expect(await FirebaseGameManager.deleteGame(gameId)).toBe(true)
    expect(await node('series/s1')).toEqual({ currentGameId: 'earlier', gameIds: ['earlier'] })
  })
})

describe('findAbandonedGames', () => {
  it('finds only stale, unplayed or missing games, and deletes nothing', async () => {
    const uid = await signIn('erin@deletion.test')
    const old = Date.now() - 40 * 24 * 60 * 60 * 1000
    const game = (createdAt: number, hands: string[], status = 'active') => ({
      metadata: { createdBy: uid, createdAt, status }, teams: ['A', 'B'],
      gameState: { hands, scores: [0, 0] },
    })
    const games: Record<string, unknown> = {
      staleUnplayed: game(old, ['12']),
      stalePlayed: game(old, ['12PCP0', '2']),
      staleFinished: game(old, ['1'], 'completed'),
      fresh: game(Date.now(), ['1']),
    }
    const updates: Record<string, unknown> = { [`userGames/${uid}/missing`]: true }
    for (const id of Object.keys(games)) {
      updates[`games/${id}`] = games[id]
      updates[`userGames/${uid}/${id}`] = true
    }
    await update(ref(db()), updates)

    expect((await FirebaseGameManager.findAbandonedGames(uid)).sort()).toEqual(['missing', 'staleUnplayed'])
    expect(Object.keys(await node(`userGames/${uid}`))).toHaveLength(5)
    expect(await node('games/staleUnplayed')).not.toBeNull()

    expect(await FirebaseGameManager.deleteGame('missing')).toBe(true)
    expect(await node(`userGames/${uid}/missing`)).toBeNull()
  })
})

describe('deleteAllUserData', () => {
  it('removes the profile, search entry, lists and solo games but keeps shared games', async () => {
    const { gameId: shared } = await completedGame()
    const alice = getCurrentUser()!.uid
    const solo = new FirebaseGameManager(['Alice', 'B', 'C', 'D'], ['We', 'They'])
    await solo.createFirebaseGame([SEATED([alice, '', '', ''])[0]!], alice)
    const soloId = solo.getGameId()!
    solo.destroy()
    await flush()
    const { username } = getCurrentUser()! // email test accounts have no display name to search by
    expect((await searchUsers(username)).some(u => u.uid === alice)).toBe(true)

    expect(await FirebaseGameManager.deleteAllUserData(alice)).toBe(true)
    for (const path of [`users/${alice}`, `directory/${alice}`, `userGames/${alice}`, `invitations/${alice}`, `games/${soloId}`]) {
      expect(await node(path), path).toBeNull()
    }
    expect(await node(`games/${shared}/metadata/createdBy`)).toBe(alice)
  })
})
