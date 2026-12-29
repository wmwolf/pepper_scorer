// @vitest-environment jsdom
//
// The award code is a separate download that can be missing (e.g. a page left open across a deploy).
// The victory screen must still appear, with confetti.

import { it, expect, vi } from 'vitest'
import { GameManager } from '../../src/lib/gameState'
import { startGameplay } from '../../src/lib/game'

const load = vi.hoisted(() => ({ attempts: 0 }))
vi.mock('../../src/lib/statistics-util.ts', () => {
  load.attempts++
  throw new Error('Failed to fetch dynamically imported module')
})

it('requests the award code at game start, and still celebrates if it is unavailable', async () => {
  HTMLCanvasElement.prototype.getContext = (() => null) as never
  vi.spyOn(console, 'error').mockImplementation(() => {})
  document.body.innerHTML = '<div id="end-game-controls"></div>'
  const gm = new GameManager(['A', 'B', 'C', 'D'], ['We', 'They'])
  gm.state.hands = ['11DHP0', '21DHP0', '31DHP']
  gm.state.scores = [28, -28]
  startGameplay(gm.state as unknown as Record<string, unknown>)
  await vi.waitFor(() => expect(load.attempts).toBeGreaterThan(0))
  expect(document.getElementById('dynamic-victory-overlay')).toBeNull()

  window.gameManager!.addHandPart('0')
  window.updateUI!()
  await vi.waitFor(() => expect(document.getElementById('confetti-canvas')).not.toBeNull())
  expect(document.querySelectorAll('#dynamic-victory-overlay')).toHaveLength(1)
  expect(document.querySelectorAll('#confetti-canvas')).toHaveLength(1)
})
