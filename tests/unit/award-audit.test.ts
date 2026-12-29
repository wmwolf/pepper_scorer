// Regression tests from the December 2026 award audit: each covers an award that went to the wrong
// person, went to someone who hadn't earned it, or described something other than what it rewarded.

import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { gameAwards, seriesAwards, evaluateAward } from '../../src/lib/pepper-awards'
import { trackAwardData, aggregateSeriesAwardData } from '../../src/lib/statistics-util'

const PLAYERS = ['Ann', 'Bob', 'Cat', 'Dan']
const TEAMS = ['We', 'They']
const defs = [...gameAwards, ...seriesAwards]

const track = (hands: string[], players = PLAYERS, winner: number | null = 0) =>
  trackAwardData(hands, players, TEAMS, [0, 0], winner)
const award = (id: string, hands: string[], players = PLAYERS, winner: number | null = 0) =>
  evaluateAward(defs.find(d => d.id === id)!, track(hands, players, winner))
const times = (n: number, ...hands: string[]) => Array.from({ length: n }, () => hands).flat()

describe('No Trump? No Problem!', () => {
  it('needs 60%, not 50%', () => {
    expect(award('no_trump_no_problem', [...times(3, '114NP1'), ...times(3, '114HP1')])).toBeNull()
    expect(award('no_trump_no_problem', [...times(3, '114NP1'), ...times(2, '114HP1')])?.winner).toBe('Ann')
  })
  it('needs three no-trump bids', () => {
    expect(award('no_trump_no_problem', times(2, '114NP1'))).toBeNull()
  })
})

describe('forced pepper bids are not held against anyone', () => {
  it('Overreaching ignores them, and needs more than minimum bids', () => {
    expect(award('overreaching', times(2, '11PHP5'))).toBeNull()
    expect(award('overreaching', times(2, '114HP5'))).toBeNull()
    const result = award('overreaching', [...times(3, '11PHP5'), '225HP4', '226HP2'])
    expect(result?.winner).toBe('Bob')
    expect(result?.statDetails).toBe('Bob averaged 5.5 points on 2 failed bids')
  })
  it('Big Talker ignores them', () => {
    expect(award('big_talker', times(3, '11PHP5'))).toBeNull()
    const result = award('big_talker', [...times(4, '11PHP5'), ...times(3, '224HP5')])
    expect(result?.winner).toBe('Bob')
    expect(result?.statDetails).toBe('Bob came up short on 3 bids')
  })
})

describe('Punching Bag', () => {
  it('ignores clubs, which the defenders are not allowed to fold', () => {
    expect(award('punching_bag', times(3, '114CP0'))).toBeNull()
    const result = award('punching_bag', [...times(3, '114CP0'), ...times(2, '224HP0')])
    expect(result?.winner).toBe('We')
    expect(result?.statDetails).toContain('went set 2 times')
  })
})

describe('Clutch Player', () => {
  it('goes to the bid that broke a tie at 42 or more', () => {
    const hands = [...times(2, '11DHF0', '22DHF0'), '116HF0', '226HF0', '115HF4', '225HF4', '334HF0']
    // Both sides pass 42 on the eighth hand, so play continues and Cat's bid wins it.
    expect(track(hands).pointsHistory.slice(-3)).toEqual([[39, 38], [43, 43], [47, 43]])
    expect(award('clutch_player', hands)?.winner).toBe('Cat')
  })
  it('is not given when the game was won on defense', () => {
    // We lead 40-0 and get over the line by setting They.
    const hands = ['11DHF0', '11DHF0', '116HF0', '116HF0', '224HP5']
    expect(track(hands).pointsHistory.at(-1)).toEqual([45, -4])
    expect(award('clutch_player', hands)).toBeNull()
  })
})

describe('Suit Specialist', () => {
  it('names the suit that earned it, not a better rate over too few bids', () => {
    const result = award('suit_specialist', [...times(4, '114SP1'), ...times(4, '114HP1'), '114HP5'])
    expect(result?.statDetails).toBe('Ann had 80% Hearts success rate (4/5 bids)')
  })
  it('does not count no-trump as a suit', () => {
    expect(award('suit_specialist', times(6, '114NP1'))).toBeNull()
  })
})

describe('Pepper Perfect', () => {
  it('needs two sets of the opponents and no failures', () => {
    // Ann makes hers; the sets are of They's pepper bids, with Ann's side defending.
    expect(award('pepper_perfect', ['41PHP1', '12PHP5', '22PHP1'])).toBeNull()
    expect(award('pepper_perfect', ['41PHP1', '12PHP5', '22PHP5'])?.winner).toBe('Ann')
    expect(award('pepper_perfect', ['41PHP5', '12PHP5', '22PHP5'])).toBeNull()
  })
})

describe('Trump Master', () => {
  it('must actually succeed most of the time', () => {
    expect(award('trump_master', [...times(4, '114HP1'), ...times(2, '114HP5')])).toBeNull()
  })
  it('needs five suited bids', () => {
    expect(award('trump_master', [...times(4, '114HP1'), '114NP1'])).toBeNull()
    expect(award('trump_master', times(5, '114HP1'))?.winner).toBe('Ann')
  })
  it('prefers the same rate over more bids', () => {
    expect(award('trump_master', [...times(5, '114HP1'), ...times(6, '224HP1')])?.winner).toBe('Bob')
  })
})

describe('Bid Specialists', () => {
  it('allows exactly one set in eight bids, as described', () => {
    const pepper = times(4, '22PHP5')
    expect(award('bid_specialists', [...pepper, ...times(7, '114HP1'), '114HP5'])?.winner).toBe('We')
    expect(award('bid_specialists', [...pepper, ...times(6, '114HP1'), '114HP5'])).toBeNull()
  })
})

describe('Great Minds Think Alike', () => {
  it('spots a shared favorite when a partner has two equal favorites', () => {
    const result = award('great_minds', [...times(3, '114CP1', '114DP1'), ...times(3, '334DP1')])
    expect(result?.winner).toBe('We')
    expect(result?.statDetails).toBe('Both partners leaned on Diamonds')
  })
})

describe('when both teams or several players qualify', () => {
  it('Dynamic Duo goes to the stronger pair and Misery to the more miserable one', () => {
    expect(award('dynamic_duo', ['11DHF0', '33DHF0', ...times(2, '22DHF0', '44DHF0')])?.winner).toBe('They')
    const start = times(4, '11PHF0')
    expect(award('misery_loves_company', [...start, ...times(2, '114HP5', '334HP5'), ...times(3, '224HP5', '444HP5')])?.winner).toBe('They')
  })

  it('settles dead heats the same way every time, without always picking the same person', () => {
    const winners = new Set<string>()
    for (let i = 0; i < 40; i++) {
      // Ann and Bob each land two moons; the padding hand only changes the seed.
      const hands = [...times(2, '11MHF0', '22MHF0'), `${(i % 4) + 1}0`, ...times(i, '10')]
      const winner = award('shoot_for_the_moons', hands)!.winner
      expect(award('shoot_for_the_moons', hands)!.winner).toBe(winner)
      winners.add(winner)
    }
    expect([...winners].sort()).toEqual(['Ann', 'Bob'])
  })
})

describe('players with number-like names', () => {
  it('are still matched to their own seat', () => {
    // JS lists object keys like "7" first, whatever order they were added in.
    const players = ['Ann', '7', 'Cat', '3']
    expect(award('shoot_for_the_moons', times(2, '11MHF0'), players)?.winner).toBe('Ann')
    const game = { hands: times(2, '22MHF0'), winner: 1, finalScores: [0, 14] as [number, number] }
    const series = aggregateSeriesAwardData([game, game], players, ['We', '1'], 1, [0, 2])
    expect(evaluateAward(defs.find(d => d.id === 'moonshot')!, series)?.winner).toBe('7')
  })
})

describe('Bid Royalty', () => {
  it('needs six bids', () => {
    expect(award('bid_royalty', times(5, '114HP1'))).toBeNull()
    expect(award('bid_royalty', times(6, '114HP1'))?.winner).toBe('Ann')
  })
})

describe('awards for quiet and lopsided games', () => {
  it('Wallflower goes to whoever won the fewest bids after the pepper round', () => {
    const others = [...times(4, '114HP1'), ...times(3, '224HP1'), ...times(2, '334HP1')]
    const pepper = times(3, '44PHP1') // forced bids don't make Dan any less of a wallflower
    expect(award('wallflower', [...pepper, ...others, '444HP1'])?.statDetails).toBe('Dan won just 1 bid after the pepper round')
    expect(award('wallflower', [...pepper, ...others])?.statDetails).toBe('Dan won no bids after the pepper round')
    expect(award('wallflower', [...others, ...times(2, '444HP1')])).toBeNull()
    expect(award('wallflower', times(7, '114HP1'))).toBeNull() // too short a game to call anyone quiet
  })

  it('Cold Feet and Folding Chairs count only folds that got nothing', () => {
    expect(award('cold_feet', [...times(4, '114HF0'), ...times(3, '114HF1')])).toBeNull()
    const result = award('cold_feet', times(5, '114HF0'))
    expect(result?.winner).toBe('They')
    expect(result?.statDetails).toBe('They folded 5 times for nothing')
    expect(award('folding_chairs', times(9, '224HF0'))).toBeNull()
    expect(award('folding_chairs', times(10, '224HF0'))?.winner).toBe('We')
  })

  it('Snatched Defeat goes to a loser that once led by 15', () => {
    const comeback = [...times(3, '11DHF0'), ...times(4, '225HF0')] // We lead 42-0, then lose per `winner`
    expect(award('snatched_defeat', comeback, PLAYERS, 1)?.statDetails).toBe('We led by 42 and still lost')
    expect(award('snatched_defeat', comeback, PLAYERS, 0)).toBeNull()
    expect(award('snatched_defeat', times(2, '11MHF0'), PLAYERS, 1)).toBeNull() // only 14
    expect(award('snatched_defeat', comeback, PLAYERS, null)).toBeNull()
  })

  it('Steamroller needs a 30-point win', () => {
    expect(award('steamroller', times(3, '11DHF0'))?.statDetails).toBe('We won by 42 points')
    expect(award('steamroller', [...times(3, '11DHF0'), '22DHF0'])).toBeNull() // 42-14
  })

  it('Flawless needs five bids and no sets', () => {
    expect(award('flawless', times(4, '114HP1'))).toBeNull()
    expect(award('flawless', times(5, '114HP1'))?.statDetails).toBe('Ann made all 5 bids')
    expect(award('flawless', [...times(5, '114HP1'), '11PHP5'])).toBeNull() // pepper bids count
  })
})

describe('award icons', () => {
  it('every award has an emoji in awardCard.ts, not the fallback trophy', () => {
    const source = readFileSync('src/lib/awardCard.ts', 'utf8')
    expect(defs.filter(d => !source.includes(`'${d.icon}': '`)).map(d => d.icon)).toEqual([])
  })
})
