// The bot simulator (src/sim) must play legal Pepper: these tests check the card rules, that every
// simulated hand is one the app itself could have recorded, and that the bots play competently.

import { describe, it, expect } from 'vitest';
import { GameManager, calculateScore, decodeHand } from '@/lib/gameState';
import { seededRng } from '@/lib/awardRng';
import {
  NO_TRUMP, POWER, SUIT_OF, deal, legalPlays, parseCard, parseHand, trickValue, type Card,
} from '@/sim/cards';
import { heuristicPlayer, playOut } from '@/sim/cardplay';
import { chooseDiscard, choosePass, handTricks } from '@/sim/evaluate';
import { solveDefenderTricks } from '@/sim/solver';
import { playGame, playSeries, type Bot } from '@/sim/engine';
import { playMatch } from '@/sim/match';
import { FIRST_GUESS, STEADY, TUNED, chooseBid, defend, grants } from '@/sim/strategy';
import { PERSONALITIES, seatTable } from '@/sim/personalities';

const [C, D, S, H] = [0, 1, 2, 3];
const steady: Bot[] = [0, 1, 2, 3].map(() => ({ strategy: TUNED, personality: STEADY }));

describe('sim cards', () => {
  it('ranks the bowers above the trump ace and moves the left bower into trump', () => {
    const [right, left, ace] = parseHand('JS JC AS');
    expect(POWER[S][right]).toBeGreaterThan(POWER[S][left]);
    expect(POWER[S][left]).toBeGreaterThan(POWER[S][ace]);
    expect(SUIT_OF[S][left]).toBe(S);
    expect(SUIT_OF[H][left]).toBe(C); // an ordinary club when hearts are trump
    expect(SUIT_OF[H][parseCard('JD')]).toBe(H);
  });

  it('makes the left bower follow trump, not its printed suit', () => {
    const hand = parseHand('JC 9H');
    expect(legalPlays(hand, S, S)).toEqual([parseCard('JC')]);
    expect(legalPlays(hand, C, S)).toEqual(hand); // void in clubs
  });

  it('lets trump beat the led suit and gives off-suit discards no value', () => {
    expect(trickValue(parseCard('9S'), H, S)).toBeGreaterThan(trickValue(parseCard('AH'), H, S));
    expect(trickValue(parseCard('AD'), H, S)).toBe(0);
    expect(trickValue(parseCard('AS'), H, NO_TRUMP)).toBe(0);
  });

  it('deals 24 distinct cards', () => {
    const hands = deal(seededRng(1));
    expect(hands.map(h => h.length)).toEqual([6, 6, 6, 6]);
    expect(new Set(hands.flat()).size).toBe(24);
  });
});

describe('sim hand judgement', () => {
  const open = (cards: string, them = 0) =>
    chooseBid(parseHand(cards), -1, false, { us: 0, them }, TUNED, STEADY, () => 0.5);

  it('counts a missing right bower as about one trump fewer', () => {
    const gap = handTricks(parseHand('JH QH 10H 9H AS 9C'), H, false) - handTricks(parseHand('KH QH 10H 9H AS 9C'), H, false);
    expect(gap).toBeGreaterThan(0.6);
    expect(gap).toBeLessThan(1.2);
  });

  it('takes a long suit under an ace, with no bower, to no trump', () => {
    expect(open('AH QH 10H 9H 9C KS')).toEqual({ level: 0, trump: NO_TRUMP });
    expect(open('AH KH QH 9H 9C 10S')).toEqual({ level: 1, trump: NO_TRUMP });
    expect(open('AH QH 9H AS 10S 9D')).toEqual({ level: 0, trump: NO_TRUMP });
  });

  it('leaves four trumps, a side ace and no bower to the aggressive', () => {
    const bid = (cards: string, name: string) =>
      chooseBid(parseHand(cards), -1, false, { us: 0, them: 0 }, TUNED, { ...PERSONALITIES[name], noise: 0 }, () => 0.5);
    expect(bid('KH QH 10H 9H AS 9C', 'bold')).toEqual({ level: 0, trump: H });
    for (const name of ['steady', 'cautious', 'stubborn', 'moonshooter']) expect(bid('KH QH 10H 9H AS 9C', name)).toBeNull();
    expect(bid('KH QH 10H 9H KS 9C', 'bold')?.trump).not.toBe(H); // no side ace
  });

  it('never bids 6 or more in a suit without the right bower, short of desperation', () => {
    const strong = 'JC AS KS QS 10S AH';
    expect(open(strong)?.level).toBeLessThanOrEqual(1);
    const rng = seededRng(9);
    for (let i = 0; i < 4000; i++) {
      const hand = deal(rng)[0];
      for (const high of [-1, 1]) {
        const c = chooseBid(hand, high, false, { us: 20, them: 20 }, TUNED, STEADY, rng);
        if (c && c.trump !== NO_TRUMP && c.level >= 2) expect(hand.some(x => POWER[c.trump][x] === 8)).toBe(true);
      }
    }
  });

  it('passes on two trumps and one side ace', () => {
    for (const rest of ['9C 10C', '9C QD', 'KC 9D', 'KC QC']) expect(open(`JH 9H AS 10S ${rest}`), rest).toBeNull();
    expect(open('JH 9H AS 10S AC 9C')).toEqual({ level: 0, trump: H });
  });

  it('counts cards: leads a low card once nobody can beat it, not an unguarded queen', () => {
    const view = (voids: number[][]) => {
      const seen = new Uint8Array(24);
      for (const c of parseHand('AS KS 9S QD 10S 9H 10H 9C')) seen[c] = 1;
      const v = [0, 1, 2].map(() => new Uint8Array(4));
      for (const [player, suit] of voids) v[player][suit] = 1;
      return { trump: NO_TRUMP, me: 0, hand: parseHand('QD 9S'), trick: [], seen, voids: v, tricksWon: [4, 0, 0] as [number, number, number] };
    };
    expect(heuristicPlayer(view([[1, S], [2, S]]))).toBe(parseCard('9S')); // both out of spades, though higher ones are unseen
    expect(heuristicPlayer(view([[1, D], [2, D]]))).toBe(parseCard('QD'));
  });

  describe('plays the way Bill does', () => {
    /** `gone` are cards already played; `table` is [player, card], where player 0 is the bidder. */
    const play = (trump: number, me: number, hand: string, gone: string, table: Array<[number, string]> = []) => {
      const mine = parseHand(hand);
      const trick = table.map(([player, card]) => ({ player, card: parseCard(card) }));
      const seen = new Uint8Array(24);
      for (const c of [...mine, ...(gone ? parseHand(gone) : []), ...trick.map(t => t.card)]) seen[c] = 1;
      return heuristicPlayer({ trump, me, hand: mine, trick, seen, voids: [0, 1, 2].map(() => new Uint8Array(4)), tricksWon: [0, 0, 0] });
    };

    it('lures out the right bower and keeps the left to get back in', () => {
      expect(play(H, 0, 'JD AH 10H AS 9C 9D', '')).toBe(parseCard('AH'));
      expect(play(H, 0, 'JH AH 10H AS 9C 9D', '')).toBe(parseCard('JH'));
    });

    it('leads the top trump on defense', () => {
      expect(play(H, 1, 'JH 9H AS KC 9D', '9S')).toBe(parseCard('JH'));
    });

    it('trumps in low when the last player probably has to follow, and high when they might not', () => {
      expect(play(H, 0, 'JH 9H AS KS 9C', '10C', [[2, 'AD']])).toBe(parseCard('9H'));
      expect(play(H, 0, 'JH 9H', 'KD QD 10D 9D 9S 10S QS KS AS 9C 10C QC KC', [[2, 'AD']])).toBe(parseCard('JH'));
    });

    it('throws from the long suit rather than unguarding a king', () => {
      expect(play(D, 1, 'KH QH 9H KS 9S', '9D', [[2, '10D'], [0, 'AD']])).toBe(parseCard('9H'));
    });

    it('stops guarding a queen three deep once the ten is gone', () => {
      const table: Array<[number, string]> = [[2, 'QD'], [0, 'AD']];
      expect(play(NO_TRUMP, 1, 'QH JH 9H 10C', '9D 10D', table)).toBe(parseCard('10C'));
      expect(play(NO_TRUMP, 1, 'QH JH 9H 10C', '9D 10H', table)).toBe(parseCard('9H')); // only the ace and king are left
    });
  });

  it('never bids on a suit without a bower unless the game is nearly lost', () => {
    const rng = seededRng(5);
    let desperate = 0;
    for (let i = 0; i < 4000; i++) {
      const hand = deal(rng)[0];
      const bowerless = (them: number) => {
        const call = chooseBid(hand, -1, false, { us: 0, them }, TUNED, STEADY, rng);
        return call && call.trump !== NO_TRUMP && !hand.some(c => POWER[call.trump][c] > 6);
      };
      expect(bowerless(20)).toBeFalsy();
      if (bowerless(38)) desperate++;
    }
    expect(desperate).toBeGreaterThan(0);
  });

  it('values a hand of top trumps as a sure sweep and a hand of nines as hopeless', () => {
    expect(handTricks(parseHand('JS JC AS KS QS AH'), S, true)).toBeGreaterThan(6);
    expect(handTricks(parseHand('9H 10H 9D 10D 9C QC'), S, false)).toBeLessThan(2);
  });

  it('passes trump first and discards from the shortest side suit', () => {
    expect(choosePass(parseHand('JC AH AD KS 9D 9H'), S)).toBe(parseCard('JC'));
    expect(choosePass(parseHand('9S AH KD KH 9D 9H'), S)).toBe(parseCard('9S')); // any trump goes before a side ace
    expect(choosePass(parseHand('9C AH KD KH 9D 9H'), S)).toBe(parseCard('AH'));
    expect(chooseDiscard(parseHand('JS AS KS QD 9H 10H'), S)).toBe(parseCard('QD'));
  });
});

describe('sim trick play', () => {
  const brute = (hands: Card[][], t: number, p: number, trick: Array<{ player: number; card: Card }>): number => {
    const led = trick.length ? SUIT_OF[t][trick[0].card] : null;
    if (trick.length === 3) {
      const w = trick.reduce((a, b) => (trickValue(b.card, led!, t) > trickValue(a.card, led!, t) ? b : a));
      return (w.player ? 1 : 0) + (hands[0].length ? brute(hands, t, w.player, []) : 0);
    }
    const results = legalPlays(hands[p], led, t).map(card =>
      brute(hands.map(h => h.filter(c => c !== card)), t, (p + 1) % 3, [...trick, { player: p, card }]));
    return p === 0 ? Math.min(...results) : Math.max(...results);
  };

  it('solver matches brute force on three-card endings', () => {
    const rng = seededRng(2);
    for (let i = 0; i < 150; i++) {
      const hands = deal(rng).slice(0, 3).map(h => h.slice(0, 3));
      expect(solveDefenderTricks(hands, i % 5, i % 3)).toBe(brute(hands, i % 5, i % 3, []));
    }
  });

  it('heuristic play lands close to perfect play on average', () => {
    const rng = seededRng(3);
    let perfect = 0;
    let actual = 0;
    const n = 1000;
    for (let i = 0; i < n; i++) {
      const [bidder, left, partner, right] = deal(rng);
      const trump = [C, D, S, H].reduce((a, b) => (handTricks(bidder, b, false) > handTricks(bidder, a, false) ? b : a));
      const out = chooseDiscard(bidder, trump);
      const held = bidder.filter(c => c !== out).concat(choosePass(partner, trump));
      perfect += solveDefenderTricks([held, left, right], trump, 0);
      actual += playOut([held, left, right], trump, out, [heuristicPlayer, heuristicPlayer, heuristicPlayer]).defenderTricks;
    }
    expect(Math.abs(perfect - actual) / n).toBeLessThan(0.15);
  });
});

describe('sim bidding', () => {
  const call = (cards: string, high: number, us: number, them: number, partner = false, strategy = TUNED) =>
    chooseBid(parseHand(cards), high, partner, { us, them }, strategy, STEADY, seededRng(1));

  it('settles for 6 on a no-trump hand that is not quite a sure sweep', () => {
    const hand = 'AS KS AH KH AD 9C';
    expect(call(hand, -1, 0, 0)).toEqual({ level: 2, trump: NO_TRUMP });
    expect(call(hand, -1, 0, 0, false, { ...TUNED, noTrumpSix: 0 })).toEqual({ level: 3, trump: NO_TRUMP });
  });

  it('bids a suicide 6 only when the opponents could not win on the tricks they take', () => {
    const weak = 'KH QH 10H AS 9D 9C'; // worth about 3
    const level = (high: number, them: number, partner = false) => call(weak, high, 20, them, partner)?.level ?? null;
    expect(level(1, 20)).toBeNull(); // their 5 doesn't win: let them have it
    expect(level(1, 37)).toBe(2);
    expect(level(1, 41)).toBeNull();
    expect(level(1, 37, true)).toBeNull(); // partner's 5 needs no saving
  });
});

describe('sim negotiation', () => {
  const level = { us: 0, them: 0 };
  it('folds a hopeless hand, but never when folding loses the game', () => {
    expect(defend(2, S, 0, level, TUNED)).toEqual({ choice: 'fold' });
    expect(defend(2, S, 0, { us: 10, them: 38 }, TUNED)).toEqual({ choice: 'play' });
  });
  it('asks for tricks on a doubtful hand, whatever the temperament', () => {
    for (const lean of [-0.4, 0]) expect(defend(0, S, 0.5, level, TUNED, lean)).toEqual({ choice: 'ask', tricks: 1 });
    expect(defend(3, S, 0.5, level, TUNED)).toEqual({ choice: 'fold' }); // nothing to ask for on a moon
  });
  it('never grants free tricks that would win the game for the defenders', () => {
    expect(grants(0, 2, 0, level, TUNED)).toBe(true);
    expect(grants(0, 2, 0, { us: 10, them: 41 }, TUNED)).toBe(false);
  });
});

describe('sim games', () => {
  it('only ever produces hands the app could have recorded', () => {
    const rng = seededRng(4);
    for (let g = 0; g < 400; g++) {
      const { manager } = playGame(seatTable('mixed', rng), rng);
      const codes = manager.state.hands;
      const scores = [0, 0];
      codes.forEach((code, i) => {
        expect(code).toMatch(/^[1-4](0|[1-4][456PMD][CDSHN][PF][0-6])$/);
        const h = decodeHand(code);
        expect(h.dealer).toBe((i % 4) + 1);
        if (i < 4) expect([h.bidWinner, h.bid]).toEqual([(h.dealer % 4) + 1, 'P']);
        else expect(h.bid).not.toBe('P');
        if (code.length === 2) return;
        if (h.trump === 'C') expect(h.decision).toBe('P');
        if (h.decision === 'F') {
          const most = h.bid === 'P' || h.bid === 4 ? 2 : h.bid === 5 ? 1 : 0;
          expect(h.tricks).toBeLessThanOrEqual(most);
        }
        calculateScore(code).forEach((s, t) => { scores[t] += s; });
      });
      expect(manager.getScores()).toEqual(scores);
      expect(manager.isGameComplete()).toBe(true);
    }
  });

  it('is reproducible from a seed', () => {
    const run = (seed: number) => {
      const rng = seededRng(seed);
      return playGame(seatTable('mixed', rng), rng).manager.state.hands;
    };
    expect(run(9)).toEqual(run(9));
    expect(run(9)).not.toEqual(run(10));
  });

  it('plays a full best-of-three that survives a save and reload', () => {
    const { manager, games } = playSeries(steady, seededRng(5));
    expect(manager.isSeriesComplete()).toBe(true);
    expect(manager.state.completedGames).toHaveLength(games.length);
    expect(Math.max(...manager.state.seriesScores!)).toBe(2);
    expect(GameManager.fromJSON(manager.toJSON()).state.seriesWinner).toBe(manager.state.seriesWinner);
  });

  it('finishes games at every kind of table', () => {
    for (const table of Object.keys(PERSONALITIES)) {
      const rng = seededRng(6);
      let hands = 0;
      for (let g = 0; g < 50; g++) hands += playGame(seatTable(table, rng), rng).hands.length;
      expect(hands / 50).toBeGreaterThan(8);
      expect(hands / 50).toBeLessThan(35);
    }
    expect(() => seatTable('nobody', seededRng(1))).toThrow(/Unknown table/);
  });

  it('tuned bots clearly beat the untuned first guess', () => {
    const r = playMatch(TUNED, FIRST_GUESS, { pairs: 600, seed: 7 });
    expect(r.winRate).toBeGreaterThan(0.55);
  }, 30000); // 1,200 games: quick on a laptop, but CI took over 5 s
});
