// @vitest-environment jsdom
//
// The victory overlay's "Make it a Series!" / "Next Game" buttons, driven through the real
// startGameplay → updateUI → overlay path. Regression coverage for the loop where a Firebase game
// bounced straight back to the victory screen: the overlay handlers reloaded the page while
// startNextGame() was still navigating to the new game.

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { GameManager } from '../../src/lib/gameState'
import { startGameplay } from '../../src/lib/game'
import { generateStatisticsHTML } from '../../src/lib/statistics-util'

const HANDS = ['12PCP0', '23PDP0', '34PHP0', '41PSP0', '124HP0', '234HP1', '314HP1', '424SP1',
  '116HP0', '23MHP0', '31DHP0', '41DHP0', '11DHP0']

const reload = vi.fn()

function completedGame(series: boolean): GameManager {
  const gm = new GameManager(['Alice', 'Bob', 'Carol', 'Dave'], ['We', 'They'])
  gm.state.hands = [...HANDS]
  gm.state.scores = gm.getScores()
  expect(gm.isGameComplete()).toBe(true)
  if (series) gm.convertToSeries()
  gm.state.isComplete = true
  return gm
}

// A local GameManager dressed with the multiplayer accessors game.ts duck-types on.
function asFirebase(gm: GameManager, opts: { isHost?: boolean; hostPresent?: boolean } = {}) {
  const startNextGame = vi.fn()
  const convertToSeries = vi.fn(async () => {})
  Object.assign(gm, {
    isFirebaseGame: () => true,
    getGameId: () => 'g1',
    getMySeat: () => 0,
    getFirebasePlayers: () => [],
    getViewerSeatInfo: () => ({ signedIn: true, seat: 0 }),
    isManualOverride: () => false,
    setManualOverride: () => {},
    isHost: () => opts.isHost ?? true,
    isHostPresent: () => opts.hostPresent ?? true,
    getDeviceRole: () => 'player',
    startNextGame,
    convertToSeries,
  })
  gm.state.firebaseGameId = 'g1'
  ;(window as unknown as { firebaseGame?: GameManager }).firebaseGame = gm
  return { startNextGame, convertToSeries }
}

async function overlay() {
  await vi.waitFor(() => {
    if (!document.getElementById('dynamic-victory-overlay')) throw new Error('no overlay yet')
  }, { timeout: 5000 })
}

const settle = () => new Promise(r => setTimeout(r, 20))
const click = (id: string) => document.getElementById(id)!.click()
const start = (gm: GameManager) => startGameplay(gm.state as unknown as Record<string, unknown>)

beforeEach(() => {
  document.body.innerHTML = '<div id="end-game-controls"></div>'
  localStorage.clear()
  reload.mockClear()
  window.location.reload = reload
  delete (window as unknown as { firebaseGame?: GameManager }).firebaseGame
  HTMLCanvasElement.prototype.getContext = (() => null) as never
})

describe('victory overlay series buttons', () => {
  it('Firebase "Make it a Series!" converts, advances, and does not reload over the navigation', async () => {
    const gm = completedGame(false)
    const mp = asFirebase(gm)
    start(gm)
    await overlay()
    click('victory-series-btn')
    await settle()
    expect(mp.convertToSeries).toHaveBeenCalledTimes(1)
    expect(mp.startNextGame).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
  })

  it('Firebase "Next Game" advances and does not reload over the navigation', async () => {
    const gm = completedGame(true)
    const mp = asFirebase(gm)
    start(gm)
    await overlay()
    click('victory-new-series-btn')
    await settle()
    expect(mp.startNextGame).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
  })

  it('respects the host-only advance policy', async () => {
    const gm = completedGame(false)
    const mp = asFirebase(gm, { isHost: false, hostPresent: true })
    start(gm)
    await overlay()
    click('victory-series-btn')
    await settle()
    expect(mp.convertToSeries).not.toHaveBeenCalled()
  })

  it('local "Make it a Series!" still persists game 2 and reloads', async () => {
    start(completedGame(false))
    await overlay()
    click('victory-series-btn')
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(JSON.parse(localStorage.getItem('currentGame')!)).toMatchObject({ isSeries: true, gameNumber: 2 })
  })

  it('Firebase "Start New Series" uses the synced path; local persists a fresh series', async () => {
    const finished = () => {
      const gm = completedGame(true)
      gm.state.seriesScores = [2, 0]
      return gm
    }
    const gm = finished()
    asFirebase(gm)
    const startNewSeriesAndNavigate = vi.fn(async () => true)
    Object.assign(gm, { startNewSeriesAndNavigate })
    start(gm)
    await overlay()
    click('victory-start-new-series-btn')
    await settle()
    expect(startNewSeriesAndNavigate).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()

    document.getElementById('dynamic-victory-overlay')!.remove()
    start(finished())
    await overlay()
    click('victory-start-new-series-btn')
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(JSON.parse(localStorage.getItem('currentGame')!)).toMatchObject({
      isSeries: true, gameNumber: 1, seriesScores: [0, 0], hands: ['2'],
    })
  })

  it('"Edit Last Tricks" rolls back the series win, so re-entering it does not count twice', async () => {
    const gm = completedGame(false)
    gm.state.hands = ['11DHP0', '21DHP0', '31DHP0'] // the last hand is the one that wins it
    gm.state.scores = gm.getScores()
    gm.state.isComplete = false
    Object.assign(gm.state, { isSeries: true, seriesScores: [0, 1], gameNumber: 2, completedGames: [] })
    gm.completeGame()
    const live = startGameplay(gm.state as unknown as Record<string, unknown>)
    expect(live.state.seriesScores).toEqual([1, 1])
    await overlay()
    click('edit-last-tricks-btn')
    await settle()
    expect(document.getElementById('dynamic-victory-overlay')).toBeNull()
    expect(live.state.seriesScores).toEqual([0, 1])
    live.addHandPart('0')
    window.updateUI!()
    expect(live.state.seriesScores).toEqual([1, 1])
    expect(live.isSeriesComplete()).toBe(false)
  })

  it('"Edit Last Tricks" is host-only when a host is present', async () => {
    const gm = completedGame(false)
    asFirebase(gm, { isHost: false, hostPresent: true })
    start(gm)
    await overlay()
    click('edit-last-tricks-btn')
    await settle()
    expect(gm.isGameComplete()).toBe(true)
    expect(document.getElementById('dynamic-victory-overlay')).not.toBeNull()
  })

  it('renders names as text, never as markup', async () => {
    document.body.innerHTML += '<table><tbody id="score-log"></tbody></table>'
    const bad = (n: string) => `${n}<img src=x onerror=1>`
    const gm = completedGame(true)
    gm.state.players = ['A', 'B', 'C', 'D'].map(bad)
    gm.state.teams = ['We', 'They'].map(bad)
    start(gm)
    await overlay()
    const stats = generateStatisticsHTML(gm.state.hands, gm.state.players, gm.state.teams, [50, 0], 0)
    document.body.insertAdjacentHTML('beforeend', stats)
    expect(document.querySelectorAll('img')).toHaveLength(0)
    expect(document.getElementById('dynamic-victory-overlay')!.textContent).toContain('We<img src=x onerror=1>')
  })

  it('labels a throw-in hand "Pass" in the score log', async () => {
    document.body.innerHTML += '<table><tbody id="score-log"></tbody></table>'
    const gm = completedGame(true)
    gm.state.hands = ['10', '21DHP0', '31DHP0', '41DHP0']
    start(gm)
    await overlay()
    expect(document.getElementById('score-log')!.textContent).toContain('Pass')
  })

  it('builds a single overlay when the UI updates repeatedly while awards load', async () => {
    const gm = completedGame(false)
    asFirebase(gm)
    start(gm)
    window.updateUI!()
    window.updateUI!()
    await overlay()
    await settle()
    expect(document.querySelectorAll('#dynamic-victory-overlay')).toHaveLength(1)
  })
})
