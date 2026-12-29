// Undoing a finished online game, the active-games list, and sign-in notifications, driven through
// the REAL FirebaseGameManager/auth against the emulator. Runs via `npm run test:emulator`.

import { beforeAll, afterEach, describe, it, expect } from 'vitest'
import { signOut } from 'firebase/auth'
import { createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth'
import { ref, get, set } from 'firebase/database'
import { getFirebaseAuth, getFirebaseDatabase } from '../../src/lib/firebase'
import { onAuthStateChange, getCurrentUser } from '../../src/lib/auth'
import { FirebaseGameManager } from '../../src/lib/firebaseGameState'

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
  const alice = await signIn('alice@test.dev')
  const bob = await signIn('bob@test.dev')
  const carol = await signIn('carol@test.dev')
  const dave = await signIn('dave@test.dev')
  await signIn('alice@test.dev')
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

describe('undoing a finished online game', () => {
  it('syncs the undo of a series-winning hand and puts the game back in play', async () => {
    const { gm, gameId } = await completedGame()
    const game1 = { winner: 0, finalScores: [42, 0] as [number, number], hands: ['12PDP0'], startTime: 1, endTime: 2 }
    gm.state.hands = ['11DHP0', '22DHP0', '31DHP0', '41DHP0', '11DHP0'] // the last hand wins it
    gm.state.scores = gm.getScores()
    Object.assign(gm.state, { isSeries: true, seriesScores: [1, 0], gameNumber: 2, completedGames: [game1] })
    gm.completeGame()
    await flush()
    expect(gm.state.seriesWinner).toBe(0)
    expect(await node(`games/${gameId}/gameState/seriesWinner`)).toBe(0)
    const other = (await FirebaseGameManager.loadFirebaseGame(gameId))!
    expect(other.state.seriesWinner).toBe(0)

    gm.undo()
    await flush()
    expect(gm.getLastSyncError()).toBeNull()
    const state = await node(`games/${gameId}/gameState`)
    expect(state).toMatchObject({ isComplete: false, seriesScores: [1, 0] })
    expect(state.seriesWinner).toBeUndefined()
    expect(await node(`games/${gameId}/metadata/status`)).toBe('active')
    // Another device must drop the undone win too, not keep its stale copy.
    expect(other.state.seriesWinner).toBeUndefined()
    expect(other.state.completedGames).toHaveLength(1)
    other.destroy()
  })
})

describe('active games list', () => {
  it('returns games in progress and skips finished and missing ones', async () => {
    const { gameId } = await completedGame()
    const uid = getCurrentUser()!.uid
    await set(ref(getFirebaseDatabase()!, `userGames/${uid}/does-not-exist`), true)
    const ids = async () => (await FirebaseGameManager.getUserActiveGames(uid)).map(g => g.id)
    expect(await ids()).toContain(gameId)
    const game = (await FirebaseGameManager.getUserActiveGames(uid)).find(g => g.id === gameId)!
    expect(game).toMatchObject({ teams: ['We', 'They'], scores: [42, 10], hands: 1 })
    await set(ref(getFirebaseDatabase()!, `games/${gameId}/metadata/status`), 'completed')
    expect(await ids()).not.toContain(gameId)
  })
})

describe('auth listeners', () => {
  it('fires once per sign-in, and one unsubscribing mid-notification does not skip the next', async () => {
    await signIn('zed@test.dev')
    await signOut(getFirebaseAuth()!)
    await flush()
    const calls: string[] = []
    const offFirst = onAuthStateChange(u => { if (u) { calls.push('first'); offFirst() } })
    const offSecond = onAuthStateChange(u => { if (u) calls.push('second') })
    await signInWithEmailAndPassword(getFirebaseAuth()!, 'zed@test.dev', PW)
    await flush()
    offSecond()
    expect(calls).toEqual(['first', 'second'])
  })
})
