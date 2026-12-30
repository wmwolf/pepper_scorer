// @vitest-environment jsdom
//
// The end screen is a separate download, and a deploy removes the old copy. So a practice game must fetch it
// at the start, while it's still there, and try again at the end if that failed.

import { afterEach, expect, it, vi } from 'vitest'
import { seededRng } from '../../src/lib/awardRng'
import { startPractice } from '../../src/practice/app'
import { hint } from '../../src/practice/hints'
import { SAVE_KEY, botMove, myDecision, myView, newSession, save, submit } from '../../src/practice/session'
import { nextDecision } from '../../src/sim/hand'

const load = vi.hoisted(() => ({ attempts: 0 }))
vi.mock('../../src/practice/finale', () => {
  load.attempts++
  if (load.attempts === 1) throw new Error('Importing a module script failed.')
  return { finaleHtml: () => 'The end', rain: () => {} }
})

afterEach(() => vi.useRealTimers())

/** Open the practice page with this game saved. */
function open(saved: string) {
  localStorage.setItem(SAVE_KEY, saved)
  document.body.innerHTML = '<div id="practice-start"></div><div id="practice-game"></div>'
  startPractice()
}

it('requests the end screen when a game starts, and retries a failed download when it ends', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  vi.useFakeTimers()

  const rng = seededRng(1)
  const s = newSession(rng)
  open(save(s))
  await vi.waitFor(() => expect(load.attempts).toBe(1))
  expect(document.querySelector('dialog')).toBeNull()

  // One hand, with the score moved to a win: a whole game of hints takes too long.
  while (nextDecision(s.hand)) {
    const d = myDecision(s)
    if (d) submit(s, hint(d, myView(s), s.game.getScores(), rng).action); else botMove(s, rng)
  }
  s.game.state.scores = [50, 0]
  expect(s.game.isGameComplete()).toBe(true)
  open(save(s))
  await vi.advanceTimersByTimeAsync(3000)
  await vi.waitFor(() => expect(document.querySelector('dialog')?.innerHTML).toBe('The end'))
})
