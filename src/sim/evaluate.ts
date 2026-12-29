// Hand valuation: what a player can judge by looking at six cards.
//
// The weights are least-squares fits to over two million played-out hands, rounded to numbers a person
// could carry around. See docs/bot-strategy.md for how they were derived and how well they predict.

/* eslint-disable no-unused-vars -- the base rule misreads parameter names in function types */
import { ACE, KING, LEFT, NO_TRUMP, POWER, QUEEN, RIGHT, SUIT_OF, bySuit, type Card } from './cards';

interface TrumpWeights {
  /**
   * What the trumps are worth depends on the bowers, because one you don't hold is probably in an
   * opponent's hand: a start, plus so much a trump (bowers included), plus something for the ace.
   */
  bowers: Record<'none' | 'left' | 'right' | 'both', { start: number; each: number; ace: number }>;
  trumpKing: number;
  /** Four or more trumps, and five or more: the small ones stop adding a full trick each. */
  four: number;
  five: number;
  /** A side ace by the length of its suit (index 1 = alone). */
  sideAce: number[];
  sideAceKing: number;
  sideKingGuarded: number;
  sideKingBare: number;
  sideVoid: number;
}

interface NoTrumpWeights {
  start: number;
  /** An ace by the length of its suit: with the suit led out, the small cards behind it win too. */
  ace: number[];
  /** Added for the king under it, in a suit of two / of three or more. */
  aceKing: [number, number];
  aceKingQueen: number;
  /** Ace and queen with a third card: the king usually falls. */
  aceQueen: number;
  kingGuarded: number;
  kingBare: number;
  kingQueen: number;
}

// Looking at the dealt six, before the exchange: the start includes what partner's card is worth.
const DEALT: TrumpWeights = {
  bowers: {
    none: { start: -0.05, each: 0.95, ace: 0.2 },
    left: { start: 0.6, each: 0.9, ace: 0.2 },
    right: { start: 1, each: 0.9, ace: 0.15 },
    both: { start: 1.7, each: 0.85, ace: 0.1 },
  },
  trumpKing: 0.1, four: -0.2, five: -0.3,
  sideAce: [0, 0.7, 0.8, 1.1], sideAceKing: 0.3, sideKingGuarded: 0.25, sideKingBare: 0.1, sideVoid: 0.15,
};
// Looking at the final six, after the exchange (or a double moon, which has none).
const HELD: TrumpWeights = {
  bowers: {
    none: { start: -2.4, each: 0.95, ace: 0.4 },
    left: { start: -1.75, each: 0.95, ace: 0.6 },
    right: { start: -1.6, each: 1.2, ace: 0.3 },
    both: { start: 0, each: 1, ace: 0.1 },
  },
  trumpKing: 0.1, four: -0.3, five: -0.55,
  sideAce: [0, 0.95, 0.9, 1], sideAceKing: 0.25, sideKingGuarded: 0.35, sideKingBare: 0.15, sideVoid: 0.5,
};
const NT_DEALT: NoTrumpWeights = {
  start: 1.45, ace: [0, 0.9, 1, 1.2, 2.1, 3], aceKing: [0.7, 0.9], aceKingQueen: 0.3, aceQueen: 0.35,
  kingGuarded: 0.3, kingBare: 0.2, kingQueen: 0.4,
};
const NT_HELD: NoTrumpWeights = {
  start: 0.05, ace: [0, 1.1, 1.15, 1.4, 2.35, 3.5], aceKing: [0.75, 1.1], aceKingQueen: 0.35, aceQueen: 0.4,
  kingGuarded: 0.15, kingBare: 0, kingQueen: 0.35,
};

const upTo = (table: number[], n: number): number => table[Math.min(n, table.length - 1)];

export const hasBower = (hand: Card[], trump: number): boolean => hand.some(c => POWER[trump][c] > ACE);

/** Expected tricks for the bidding side (0-6 scale) if this hand calls `trump`. */
export function handTricks(hand: Card[], trump: number, afterExchange: boolean): number {
  const suits = bySuit(hand, trump);
  if (trump === NO_TRUMP) {
    const w = afterExchange ? NT_HELD : NT_DEALT;
    let v = w.start;
    for (const s of suits) {
      if (s[0] === ACE) {
        v += upTo(w.ace, s.length);
        if (s[1] === KING) v += w.aceKing[s.length > 2 ? 1 : 0] + (s[2] === QUEEN ? w.aceKingQueen : 0);
        else if (s[1] === QUEEN && s.length > 2) v += w.aceQueen;
      } else if (s[0] === KING) {
        v += (s.length > 1 ? w.kingGuarded : w.kingBare) + (s[1] === QUEEN ? w.kingQueen : 0);
      }
    }
    return v;
  }
  const w = afterExchange ? HELD : DEALT;
  const trumps = suits[trump];
  const right = trumps.includes(RIGHT);
  const left = trumps.includes(LEFT);
  const b = w.bowers[right ? (left ? 'both' : 'right') : left ? 'left' : 'none'];
  let v = b.start + b.each * trumps.length;
  if (trumps.includes(ACE)) v += b.ace;
  if (trumps.includes(KING)) v += w.trumpKing;
  if (trumps.length > 3) v += w.four;
  if (trumps.length > 4) v += w.five;
  for (let i = 0; i < 4; i++) {
    const s = suits[i];
    if (i === trump) continue;
    if (s.length === 0) v += w.sideVoid;
    else if (s[0] === ACE) v += upTo(w.sideAce, s.length) + (s[1] === KING ? w.sideAceKing : 0);
    else if (s[0] === KING) v += s.length > 1 ? w.sideKingGuarded : w.sideKingBare;
  }
  return v;
}

const best = (hand: Card[], score: (_c: Card) => number): Card => {
  let pick = hand[0];
  let top = -Infinity;
  for (const c of hand) { const v = score(c); if (v > top) { top = v; pick = c; } }
  return pick;
};

/** Partner's pass: a bower or trump ace, then a side ace, then the highest other trump. */
export function choosePass(hand: Card[], trump: number): Card {
  return best(hand, c => {
    const p = POWER[trump][c];
    if (SUIT_OF[trump][c] === trump) return p >= ACE ? 100 + p : 50 + p;
    return p === ACE ? 80 : p;
  });
}

/** Bidder's discard: the lowest card of the shortest side suit; never a trump or ace by choice. */
export function chooseDiscard(hand: Card[], trump: number): Card {
  return best(hand, c => {
    const suit = SUIT_OF[trump][c];
    const p = POWER[trump][c];
    if (suit === trump) return -100 - p;
    if (p === ACE) return -90;
    return -10 * hand.filter(x => SUIT_OF[trump][x] === suit).length - p;
  });
}
