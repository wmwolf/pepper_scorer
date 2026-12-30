// The step-by-step hand (src/sim/hand.ts) and the defenders' table talk. A person will answer the same
// questions the bots do, so these check that it holds up against ANY legal choice, not just sensible ones.

import { describe, it, expect } from 'vitest';
import { GameManager } from '@/lib/gameState';
import { seededRng } from '@/lib/awardRng';
import { TRUMPS, deal, parseCard, parseHand, type Rng } from '@/sim/cards';
import { decide } from '@/sim/bots';
import { enterHand } from '@/sim/engine';
import {
  act, defendersOf, handCode, nextDecision, partnerOf, startHand, viewFor, type Action, type Decision, type HandState,
} from '@/sim/hand';
import { PERSONALITIES } from '@/sim/personalities';
import { STEADY, TUNED, callsBluff, defend } from '@/sim/strategy';
import { NOTHING, announce, combined, hear, ownStops, say, type Talk } from '@/sim/talk';

const [C, S, H, N] = [0, 2, 3, 4];

/** Any legal action, picked blindly. */
function randomAction(d: Decision, rng: Rng): Action {
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rng() * xs.length)]!;
  switch (d.kind) {
    case 'bid': return { kind: 'bid', level: pick([null, null, ...d.levels]) };
    case 'trump': return { kind: 'trump', trump: Math.floor(rng() * TRUMPS.length) };
    case 'talk': return { kind: 'talk', talk: { ...NOTHING, off: Math.floor(rng() * 3) } };
    case 'defend': {
      const choice = pick(d.maxAsk > 0 ? ['play', 'fold', 'ask'] as const : ['play', 'fold'] as const);
      return choice === 'ask' ? { kind: 'defend', choice, tricks: 1 + Math.floor(rng() * d.maxAsk) } : { kind: 'defend', choice };
    }
    case 'grant': return { kind: 'grant', yes: rng() < 0.5 };
    case 'refused': return { kind: 'refused', choice: pick(d.maxAsk > 0 ? ['play', 'fold', 'ask'] as const : ['play', 'fold'] as const) };
    default: return { kind: d.kind, card: pick(d.cards) };
  }
}

describe('step-by-step hand', () => {
  it('turns any legal choices into hands the app accepts, and can be saved at any point', () => {
    const rng = seededRng(4);
    const seen = new Set<string>();
    for (let g = 0; g < 60; g++) {
      const m = new GameManager(['A', 'B', 'C', 'D'], ['X', 'Y']);
      for (let i = 0; !m.isGameComplete() && i < 60; i++) {
        let s = startHand(m.getDealer(), i < 4, deal(rng));
        for (let d = nextDecision(s); d; d = nextDecision(s)) {
          seen.add(d.kind);
          s = JSON.parse(JSON.stringify(s)) as HandState;
          act(s, randomAction(d, rng));
        }
        enterHand(m, handCode(s));
        expect(m.state.hands.filter(h => h.length > 1).at(-1)).toBe(handCode(s));
      }
    }
    expect([...seen].sort()).toEqual(['bid', 'card', 'defend', 'discard', 'grant', 'pass', 'refused', 'talk', 'trump']);
  });

  it('never shows a player a card they should not see', () => {
    const rng = seededRng(8);
    for (let g = 0; g < 200; g++) {
      const s = startHand(1 + (g % 4), g % 3 === 0, deal(rng));
      const dealt = s.hands.map(h => h.slice());
      for (let d = nextDecision(s); d; d = nextDecision(s)) {
        for (const seat of [1, 2, 3, 4]) {
          const v = viewFor(s, seat);
          expect(v).not.toHaveProperty('hands');
          expect(v.hand).toEqual(s.hands[seat - 1]);
          const inExchange = seat === s.bidder || (s.bidder > 0 && seat === partnerOf(s.bidder));
          if (!inExchange) expect([v.passed, v.discarded]).toEqual([null, null]);
          // The bidder picks a discard without seeing the gift.
          if (seat === s.bidder && !s.exchanged) expect(v.passed).toBeNull();
        }
        act(s, randomAction(d, rng));
      }
      expect(dealt.flat()).toHaveLength(24);
    }
  });

  const opened = (level: number, trump: number): HandState => {
    const s = startHand(4, false, deal(seededRng(2)));
    act(s, { kind: 'bid', level });
    for (let i = 0; i < 3; i++) act(s, { kind: 'bid', level: null });
    act(s, { kind: 'trump', trump });
    return s;
  };
  const exchange = (s: HandState) => {
    act(s, { kind: 'pass', card: s.hands[partnerOf(s.bidder) - 1]![0]! });
    act(s, { kind: 'discard', card: s.hands[s.bidder - 1]![0]! });
  };

  it('rejects illegal actions', () => {
    const s = startHand(4, false, deal(seededRng(2)));
    expect(() => act(s, { kind: 'trump', trump: H })).toThrow(/Expected bid/);
    act(s, { kind: 'bid', level: 1 });
    expect(() => act(s, { kind: 'bid', level: 1 })).toThrow(/beat the table/);
    const five = opened(1, H);
    expect(() => act(five, { kind: 'pass', card: five.hands[0]![0]! })).toThrow(/may not be used/); // the bidder's own card
    exchange(five);
    act(five, { kind: 'talk', talk: NOTHING });
    act(five, { kind: 'talk', talk: NOTHING });
    expect(() => act(five, { kind: 'defend', choice: 'ask', tricks: 2 })).toThrow(/cannot ask/); // only 1 on a five
    act(five, { kind: 'defend', choice: 'play' });
    const lead = nextDecision(five)!;
    expect(lead).toMatchObject({ kind: 'card', seat: five.bidder });
  });

  it('allows asking for up to two tricks on a 4, one on a 5, and none on a 6, moon or double moon', () => {
    [2, 1, 0, 0, 0].forEach((most, level) => {
      const reachDefense = () => {
        const s = opened(level, H);
        if (level < 4) exchange(s);
        act(s, { kind: 'talk', talk: NOTHING });
        act(s, { kind: 'talk', talk: NOTHING });
        return s;
      };
      expect(nextDecision(reachDefense())).toMatchObject({ kind: 'defend', maxAsk: most });
      for (const tricks of [1, 2, 3]) {
        const ask = () => act(reachDefense(), { kind: 'defend', choice: 'ask', tricks });
        if (tricks <= most) expect(ask, `${tricks} on level ${level}`).not.toThrow();
        else expect(ask, `${tricks} on level ${level}`).toThrow(/cannot ask/);
      }
    });
  });

  it('makes players follow suit, with the left bower as a trump', () => {
    const s = startHand(4, false, [
      parseHand('JH AH KH QH 10H 9H'), parseHand('JD AC KC QC 9C 10C'), parseHand('AD KD QD 10D 9D AS'), parseHand('9S 10S JS QS KS JC'),
    ]);
    act(s, { kind: 'bid', level: 4 });
    for (let i = 0; i < 3; i++) act(s, { kind: 'bid', level: null });
    act(s, { kind: 'trump', trump: H });
    expect(nextDecision(s)!.kind).toBe('talk'); // a double moon has no exchange
    act(s, { kind: 'talk', talk: NOTHING });
    act(s, { kind: 'talk', talk: NOTHING });
    act(s, { kind: 'defend', choice: 'play' });
    act(s, { kind: 'card', card: parseCard('AH') });
    expect(nextDecision(s)).toEqual({ kind: 'card', seat: 2, cards: [parseCard('JD')] });
    act(s, { kind: 'card', card: parseCard('JD') });
    expect(nextDecision(s)).toMatchObject({ seat: 4 }); // seat 3, the bidder's partner, sits out
  });

  it('skips talk and negotiation when clubs are trump', () => {
    const s = opened(0, C);
    exchange(s);
    expect(nextDecision(s)).toMatchObject({ kind: 'card', seat: s.bidder });
  });

  it('lets a chosen seat speak for its team', () => {
    for (const human of [2, 4]) {
      const s = startHand(4, false, deal(seededRng(2)), [human]);
      act(s, { kind: 'bid', level: 0 });
      for (let i = 0; i < 3; i++) act(s, { kind: 'bid', level: null });
      act(s, { kind: 'trump', trump: H });
      exchange(s);
      expect(defendersOf(s.bidder)).toEqual([2, 4]);
      act(s, { kind: 'talk', talk: NOTHING });
      act(s, { kind: 'talk', talk: NOTHING });
      expect(nextDecision(s)).toEqual({ kind: 'defend', seat: human, maxAsk: 2 });
    }
  });
});

describe('negotiation', () => {
  it('needs two stops to stay on a 4 or a 5, and asks with fewer', () => {
    for (const trump of [H, N]) {
      expect(defend(0, trump, 1.5, { us: 10, them: 10 }, TUNED)).toEqual({ choice: 'ask', tricks: 2 });
      expect(defend(1, trump, 1.5, { us: 10, them: 10 }, TUNED)).toEqual({ choice: 'ask', tricks: 1 });
      for (const level of [0, 1]) expect(defend(level, trump, 2, { us: 10, them: 10 }, TUNED)).toEqual({ choice: 'play' });
    }
  });

  it('counts crowded stops for less in no trump, and side stops only so far against a suit', () => {
    const stops = (off: number, longOn = 0): Talk => ({ ...NOTHING, off, longOn });
    const settle = (level: number, trump: number, a: Talk, b: Talk) => defend(level, trump, combined([a, b], trump), { us: 10, them: 10 }, TUNED).choice;
    // In no trump, one player with two will have to throw one away.
    expect(combined([stops(1), stops(1)], N)).toBeGreaterThan(combined([stops(2), stops(0)], N));
    expect(settle(2, N, stops(1), stops(1))).toBe('play');
    expect(settle(2, N, stops(2), stops(0))).toBe('fold');
    // The bidder can trump side suits, however many are stopped. A chance in trump changes that.
    expect(settle(1, H, stops(3), stops(2))).toBe('ask');
    expect(settle(1, H, stops(2, 1), stops(1))).toBe('play');
  });

  it('trusts its own aces more than its own guarded kings in no trump', () => {
    const own = (cards: string) => ownStops(parseHand(cards));
    expect(own('AS AH 10D 9D 10C 9C')).toBe(2);
    expect(own('AS KH 9H 10D 9D 9C')).toBeCloseTo(1.7);
    expect(own('AS AH 10D 9D 10C 9C')).toBeGreaterThanOrEqual(TUNED.stayNoTrump[1]!);
    // Three guarded kings: there's no keeping them all.
    expect(own('KS 9S KH 9H KD 9D')).toBeLessThan(TUNED.stayNoTrump[1]!);
    expect(own('KS QS JS 10S 9S 9D')).toBe(0);
  });

  it('has some bots stay after a refusal, so that refusing is never quite safe', () => {
    const [cautious, bold] = [0.15, 0.5].map(calls => ({ ...STEADY, calls }));
    expect(callsBluff(0, 1.75, bold!)).toBe(0.5);
    expect(callsBluff(0, 1.75, bold!)).toBeGreaterThan(callsBluff(0, 1.75, cautious!));
    expect(callsBluff(0, 0.5, bold!)).toBeLessThan(callsBluff(0, 1, bold!));
    expect(callsBluff(1, 1, bold!)).toBeLessThan(callsBluff(0, 1, bold!)); // it costs more on a 5
    expect(callsBluff(0, 1.75, STEADY)).toBe(0); // hints and the award simulator

    /** How often a team of these is refused for the last time, and stays. */
    const stays = (calls: number): number => {
      const rng = seededRng(5);
      const bot = { strategy: TUNED, personality: { ...STEADY, calls } };
      let refused = 0;
      let stayed = 0;
      for (let n = 0; n < 1500; n++) {
        const h = startHand(1 + (n % 4), false, deal(rng), [1, 2, 3, 4]);
        for (let d = nextDecision(h); d && d.kind !== 'card'; d = nextDecision(h)) {
          const a = decide(d, viewFor(h, d.seat), bot, [10, 10], rng, {});
          if (a.kind === 'refused' && a.choice !== 'ask') { refused++; stayed += +(a.choice === 'play'); }
          act(h, a);
        }
      }
      return stayed / refused;
    };
    expect(stays(0)).toBe(0);
    expect(stays(0.5)).toBeGreaterThan(0.1);
    expect(stays(0.5)).toBeLessThan(0.5);
  });

  const asking = (level: number) => {
    const s = startHand(4, false, deal(seededRng(2)));
    act(s, { kind: 'bid', level });
    for (let i = 0; i < 3; i++) act(s, { kind: 'bid', level: null });
    act(s, { kind: 'trump', trump: H });
    act(s, { kind: 'pass', card: s.hands[2]![0]! });
    act(s, { kind: 'discard', card: s.hands[0]![0]! });
    for (let i = 0; i < 2; i++) act(s, { kind: 'talk', talk: NOTHING });
    return s;
  };

  it('lets the defenders ask for one after two is refused, but only once', () => {
    const s = asking(0);
    act(s, { kind: 'defend', choice: 'ask', tricks: 2 });
    act(s, { kind: 'grant', yes: false });
    expect(nextDecision(s)).toMatchObject({ kind: 'refused', maxAsk: 1 });
    act(s, { kind: 'refused', choice: 'ask' });
    expect(nextDecision(s)).toMatchObject({ kind: 'grant', seat: 1, tricks: 1 });
    const agreed = JSON.parse(JSON.stringify(s)) as HandState;
    act(agreed, { kind: 'grant', yes: true });
    expect(handCode(agreed)).toBe('414HF1');
    act(s, { kind: 'grant', yes: false });
    expect(nextDecision(s)).toMatchObject({ kind: 'refused', maxAsk: 0 });
    expect(() => act(s, { kind: 'refused', choice: 'ask' })).toThrow();
  });

  it('has nothing further to ask for once one is refused', () => {
    for (const level of [0, 1]) {
      const s = asking(level);
      act(s, { kind: 'defend', choice: 'ask', tricks: 1 });
      act(s, { kind: 'grant', yes: false });
      expect(nextDecision(s)).toMatchObject({ kind: 'refused', maxAsk: 0 });
    }
  });
});

describe('table talk', () => {
  const talk = (cards: string, trump = S, reach = 0) => announce(parseHand(cards), trump, reach);
  const REACHES = [-0.6, -0.2, 0, 0.2, 0.6];

  it('calls the right, a guarded left, ace three deep and king four deep "one on" at any temperament', () => {
    for (const hand of ['JS 9H 10H 9D 10D QC', 'JC 9S 10H 9D 10D QC', 'AS 10S 9S 9D 10D QC', 'KS QS 10S 9S 10D QC']) {
      for (const reach of REACHES) expect(talk(hand, S, reach), hand).toMatchObject({ on: 1, longOn: 0 });
    }
    expect(talk('JS JC 9H 9D 10D QC').on).toBe(2);
    expect(talk('JC 9H 10H 9D 10D QC').on).toBe(0); // the bare left falls to the right
  });

  it('never calls a lone side ace long', () => {
    for (const reach of REACHES) expect(talk('AH 9D 10D JD 9C 10C', S, reach)).toMatchObject({ off: 1, longOff: 0 });
  });

  it('calls doubtful stops long, depending on temperament', () => {
    const aceThreeDeep = 'AH 10H 9H 9D 10D QC';
    expect(talk(aceThreeDeep)).toMatchObject({ off: 0, longOff: 1 });
    expect(talk(aceThreeDeep, S, 0.2)).toMatchObject({ off: 1, longOff: 0 });
    const kingThreeDeep = 'KH 10H 9H 9D 10D QC';
    expect(talk(kingThreeDeep)).toEqual(NOTHING);
    expect(talk(kingThreeDeep, S, 0.2)).toMatchObject({ longOff: 1 });
  });

  it('calls a guarded side king a plain stop, and one three deep long at most', () => {
    expect(talk('KH 9H 9D 10D JD QC')).toMatchObject({ off: 1, longOff: 0 });
    expect(talk('KH 9H 9D 10D JD QC', N)).toMatchObject({ off: 1, longOff: 0 });
    expect(talk('KH 10H 9H 9D 10D QC', N)).toMatchObject({ off: 0, longOff: 1 });
  });

  it('says it the way players do', () => {
    const t = (parts: Partial<Talk>) => say({ ...NOTHING, ...parts });
    expect(t({ off: 1, longOff: 1 })).toBe('One off and one long off.');
    expect(t({ on: 1, off: 2 })).toBe('One on and two off.');
    expect(t({})).toBe('Nothing.');
    const nt = (parts: Partial<Talk>) => say({ ...NOTHING, ...parts }, N);
    expect(nt({ off: 1, longOff: 1 })).toBe('One stop and one long.');
    expect(nt({ off: 2 })).toBe('Two stops.');
    expect(nt({ longOff: 1 })).toBe('One long stop.');
    expect(nt({})).toBe('Nothing.');
  });

  it('bots always stay on a real on-suit stop, but not on a lone side ace', () => {
    const settle = (left: Talk, personality = STEADY) => {
      const s = startHand(4, false, deal(seededRng(2)));
      act(s, { kind: 'bid', level: 0 });
      for (let i = 0; i < 3; i++) act(s, { kind: 'bid', level: null });
      act(s, { kind: 'trump', trump: H });
      act(s, { kind: 'pass', card: s.hands[2]![0]! });
      act(s, { kind: 'discard', card: s.hands[0]![0]! });
      act(s, { kind: 'talk', talk: left });
      act(s, { kind: 'talk', talk: NOTHING });
      return decide(nextDecision(s)!, viewFor(s, 2), { strategy: TUNED, personality }, [0, 0], () => 0.5, {});
    };
    for (const p of Object.values(PERSONALITIES)) {
      expect(settle({ ...NOTHING, on: 1 }, p), p.name).toEqual({ kind: 'defend', choice: 'play' });
      if (p.name !== 'stubborn') expect(settle({ ...NOTHING, off: 1 }, p), p.name).toEqual({ kind: 'defend', choice: 'ask', tricks: 1 });
    }
    expect(hear({ ...NOTHING, off: 1 }, N)).toBeGreaterThan(hear({ ...NOTHING, off: 1 }, S)); // no ruffing without trump
  });
});
