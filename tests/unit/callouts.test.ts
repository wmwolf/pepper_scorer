// Big fours and "Sayonara!", in the scorer and in practice, and the bidder's lead without a sure winner.
import { describe, it, expect } from 'vitest';
import { isBigFour, isDoubleMoonSet } from '@/lib/callouts';
import { parseHand, type Card } from '@/sim/cards';
import { act, nextDecision, startHand, viewFor, type HandState } from '@/sim/hand';
import { announce, isBulletproof } from '@/sim/talk';
import { hint } from '@/practice/hints';
import { saying } from '@/practice/render';

const [CLUBS, HEARTS, NO_TRUMP] = [0, 'CDSH'.indexOf('H'), 4];

/** Seat 1 holds `mine`, seat 2 `theirs`; the other cards are dealt out in order. */
function deal(mine: string, theirs = ''): Card[][] {
  const [a, b] = [parseHand(mine), theirs ? parseHand(theirs) : []];
  const rest = Array.from({ length: 24 }, (_, c) => c).filter(c => !a.includes(c) && !b.includes(c));
  while (b.length < 6) b.push(rest.shift()!);
  return [a, b, rest.slice(0, 6), rest.slice(6)];
}

/** Seat 1 bids and calls trump, everyone else passes. */
function called(hands: Card[][], level: number, trump: number): HandState {
  const h = startHand(4, false, hands);
  act(h, { kind: 'bid', level });
  for (let i = 0; i < 3; i++) act(h, { kind: 'bid', level: null });
  act(h, { kind: 'trump', trump });
  return h;
}

describe('call-outs', () => {
  it('knows a big four and a set double moon from the hand', () => {
    expect(['114HP0', '11PNP0'].every(isBigFour)).toBe(true);
    // clubs are forced, a fold isn't a sweep, one trick, a 5, unfinished
    expect(['114CP0', '114HF0', '114HP1', '115HP0', '114HP', '10'].some(isBigFour)).toBe(false);
    expect(isDoubleMoonSet('11DHP1')).toBe(true);
    expect(['11DHP0', '11DHF0', '11MHP1', '11DHP', '10'].some(isDoubleMoonSet)).toBe(false);
  });

  it('knows a bulletproof stop', () => {
    const sure = (cards: string, trump = HEARTS) => isBulletproof(parseHand(cards), trump);
    expect(sure('JH 9C 10C QC 9S 10S')).toBe(true);
    expect(sure('JD 9H 10C QC 9S 10S')).toBe(true);
    expect(sure('JD 9C 10C QC 9S 10S')).toBe(false);
    expect(sure('AH 10H 9H QC 9S 10S')).toBe(true);
    expect(sure('AH 10H AC AS AD 10S')).toBe(false);
    expect(sure('KH QH 10H 9H 9S 10S')).toBe(true);
    expect(sure('KH QH 10H 9C 9S 10S')).toBe(false);
    expect(sure('AH AC AS AD 9S 10S', NO_TRUMP)).toBe(true);
    expect(sure('AH AC AS KD QD JD', NO_TRUMP)).toBe(false);
  });

  it('says "Sayonara!" to a double moon, and only then', () => {
    const hands = () => deal('AH KH QH AS AC KC', 'JH 9H 9C 10C 9S 10S');
    const talkFrom2 = (level: number) => {
      const h = called(hands(), level, HEARTS);
      while (nextDecision(h)!.kind !== 'talk') {
        const d = nextDecision(h)!;
        if (d.kind === 'pass' || d.kind === 'discard') act(h, { kind: d.kind, card: d.cards[0] });
      }
      expect(hint(nextDecision(h)!, viewFor(h, 2), [0, 0]).text.includes('Sayonara')).toBe(level === 4);
      act(h, { kind: 'talk', talk: announce(h.hands[1], HEARTS) });
      return saying(h)[2].text;
    };
    expect(talkFrom2(4)).toBe('Sayonara!');
    expect(talkFrom2(3)).not.toBe('Sayonara!');
    // Nobody counts stops against clubs, but it still gets said.
    const clubs = called(deal('AC KC QC AS AH KH', 'JC 9H 9D 10D 9S 10S'), 4, CLUBS);
    expect(saying(clubs)[2]?.text).toBe('Sayonara!');
    expect(saying(clubs)[4]).toBeUndefined();
  });
});

describe('leading without a sure winner', () => {
  const leadHint = (cards: string) => {
    const h = called(deal('9C 10C 9D 10D 9S 10S'), 0, HEARTS);
    // Straight to the first card, holding exactly these.
    const mine = parseHand(cards);
    const rest = Array.from({ length: 24 }, (_, c) => c).filter(c => !mine.includes(c));
    Object.assign(h, { hands: [mine, rest.slice(0, 6), rest.slice(6, 12), rest.slice(12)], exchanged: true, play: true, passed: mine[0], discarded: rest[17] });
    return hint(nextDecision(h)!, viewFor(h, 1), [0, 0], () => 0.5).text;
  };

  it('lures out the higher trump with three or more', () => {
    expect(leadHint('JD AH 9H KC QS 10S')).toContain('Only the right bower (jack of hearts) can beat it. Try to lure it out now, while you still have two trumps left');
  });

  it('runs trumps once they are drawn, and keeps the losing side card for last', () => {
    for (const cards of ['JH JD AH QH 10H JC', 'JH JD KH QH 9H 10S']) {
      const mine = parseHand(cards);
      const loser = mine[5];
      const rest = Array.from({ length: 24 }, (_, c) => c).filter(c => !mine.includes(c));
      const h = called(deal('9C 10C 9D 10D 9S 10S'), 0, HEARTS);
      Object.assign(h, { hands: [mine, rest.slice(0, 6), rest.slice(6, 12), rest.slice(12)], exchanged: true, play: true, passed: mine[0], discarded: rest[17] });
      const led: Card[] = [];
      for (let d = nextDecision(h); d?.kind === 'card'; d = nextDecision(h)) {
        const best = hint(d, viewFor(h, d.seat), [0, 0], () => 0.5);
        if (d.seat === 1) led.push((best.action as { card: Card }).card);
        if (d.seat === 1 && led.length === 4) expect(best.text).toContain('The defenders are out of trump');
        act(h, best.action);
      }
      expect(led.indexOf(loser)).toBe(5);
    }
  });

  it('saves a short trump holding, and leads the best side card', () => {
    expect(leadHint('JD 9H KC 10C QS 10S')).toMatch(/^Play the king of clubs\. You have no sure winner.*Save your trumps/);
  });
});
