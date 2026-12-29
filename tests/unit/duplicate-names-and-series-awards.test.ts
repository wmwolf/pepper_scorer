import { describe, it, expect } from 'vitest'
import { GameManager } from '../../src/lib/gameState'
import { uniqueNames } from '../../src/lib/displayNames'
import { aggregateSeriesAwardData, trackAwardData } from '../../src/lib/statistics-util'

const TEAMS = ['We', 'They']
// Seat 1 wins three double moons; seat 3 is the last dealer.
const HANDS = ['11DHP0', '21DHP0', '31DHP0']

function finishGame(gm: GameManager) {
  gm.state.hands = [...HANDS]
  gm.state.scores = gm.getScores()
  gm.completeGame()
}

describe('uniqueNames', () => {
  it('numbers repeats without colliding with an existing name', () => {
    expect(uniqueNames(['John', 'Ann', 'John', 'John'])).toEqual(['John', 'Ann', 'John (2)', 'John (3)'])
    expect(uniqueNames(['John', 'John (2)', 'John', 'Bo'])).toEqual(['John', 'John (2)', 'John (3)', 'Bo'])
    expect(new Set(uniqueNames(['John', 'John', 'John (2)', 'Bo'])).size).toBe(4)
    expect(uniqueNames(['A', 'B', 'C', 'D'])).toEqual(['A', 'B', 'C', 'D'])
  })
})

describe('players sharing a name', () => {
  it('passes the deal by seat', () => {
    const gm = new GameManager(['Ann', 'John', 'Bo', 'John'], TEAMS)
    finishGame(gm)
    gm.convertToSeries()
    gm.startNextGame()
    expect(gm.state.hands).toEqual(['4'])
  })

  it('keeps their award stats apart', () => {
    const data = trackAwardData(HANDS, ['John', 'Ann', 'John', 'Bo'], TEAMS, [42, 0], 0)
    expect(data.playerStats['John']!.bidsWon).toBe(3)
    expect(data.playerStats['John (2)']!.bidsWon).toBe(0)
  })
})

describe('series awards', () => {
  it('count the deciding game once', () => {
    const gm = new GameManager(['A', 'B', 'C', 'D'], TEAMS)
    finishGame(gm)
    gm.convertToSeries()
    gm.startNextGame()
    finishGame(gm)
    expect(gm.isSeriesComplete()).toBe(true)
    const s = gm.state
    const data = aggregateSeriesAwardData(s.completedGames!, s.players, s.teams, s.seriesWinner!, s.seriesScores)
    expect(data.hands).toHaveLength(HANDS.length * 2)
    expect(data.playerStats['A']!.bidsWon).toBe(6)
  })
})
