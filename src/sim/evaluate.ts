// Hand valuation: what a player can judge by looking at six cards.
//
// The weights are least-squares fits to ~200,000 played-out hands, rounded to numbers a person could
// carry around. See docs/bot-strategy.md for how they were derived and how well they predict.

/* eslint-disable no-unused-vars -- the base rule misreads parameter names in function types */
import { ACE, KING, LEFT, NO_TRUMP, POWER, QUEEN, RIGHT, SUIT_OF, type Card } from './cards';

/** Card powers by effective suit, high to low. */
function bySuit(hand: Card[], trump: number): number[][] {
  const suits: number[][] = [[], [], [], []];
  for (const c of hand) suits[SUIT_OF[trump][c]].push(POWER[trump][c]);
  for (const s of suits) if (s.length > 1) s.sort((a, b) => b - a);
  return suits;
}

interface TrumpWeights {
  base: number;
  /** Indexed by trump power: 9, 10, -, Q, K, A, left, right. */
  trump: Record<number, number>;
  sideAce: number;
  sideAceKing: number;
  sideKingGuarded: number;
  sideKingBare: number;
  sideVoid: number;
}

// Looking at the dealt six, before the exchange: `base` is what partner's card is worth.
const DEALT: TrumpWeights = {
  base: 0.7, trump: { 1: 0.7, 2: 0.7, 4: 0.7, 5: 0.8, 6: 0.9, 7: 1.15, 8: 1.55 },
  sideAce: 0.7, sideAceKing: 0.4, sideKingGuarded: 0.25, sideKingBare: 0.1, sideVoid: 0.2,
};
// Looking at the final six, after the exchange (or a double moon, which has none).
const HELD: TrumpWeights = {
  base: -1.75, trump: { 1: 0.7, 2: 0.75, 4: 0.8, 5: 0.9, 6: 1.1, 7: 1.5, 8: 2.15 },
  sideAce: 0.95, sideAceKing: 0.35, sideKingGuarded: 0.3, sideKingBare: 0.1, sideVoid: 0.5,
};

/** Expected tricks for the bidding side (0-6 scale) if this hand calls `trump`. */
export function handTricks(hand: Card[], trump: number, afterExchange: boolean): number {
  const suits = bySuit(hand, trump);
  let v: number;
  if (trump === NO_TRUMP) {
    v = afterExchange ? 0.7 : 1.75;
    for (const s of suits) {
      if (s[0] === ACE) {
        v += afterExchange ? 1 : 0.9;
        if (s[1] === KING) {
          v += afterExchange ? 0.85 : 0.65;
          if (afterExchange && s[2] === QUEEN) v += 0.35;
        }
        if (afterExchange && s.length >= 3) v += s.length >= 4 ? 1.45 : 0.55;
      } else if (s[0] === KING) {
        v += afterExchange ? -0.25 : 0.15;
        if (s[1] === QUEEN) v += 0.25;
      }
    }
    return v;
  }
  const w = afterExchange ? HELD : DEALT;
  v = w.base;
  for (let i = 0; i < 4; i++) {
    const s = suits[i];
    if (i === trump) {
      for (const p of s) v += w.trump[p];
    } else if (s.length === 0) v += w.sideVoid;
    else if (s[0] === ACE) v += w.sideAce + (s[1] === KING ? w.sideAceKing : 0);
    else if (s[0] === KING) v += s.length > 1 ? w.sideKingGuarded : w.sideKingBare;
  }
  return v;
}

/** Defensive "stops": tricks this hand expects to take on defense against `trump`. */
export function stops(hand: Card[], trump: number): number {
  const suits = bySuit(hand, trump);
  let v = 0;
  for (let i = 0; i < 4; i++) {
    const s = suits[i];
    if (s.length === 0) continue;
    if (trump === NO_TRUMP) {
      if (s[0] === ACE) v += 1;
      else if (s[0] === KING) v += s.length > 1 ? 0.45 : 0.2;
      else if (s[0] === QUEEN && s.length >= 3) v += 0.1;
    } else if (i === trump) {
      if (s[0] === RIGHT) v += s[1] === LEFT ? 2.6 : 1.55;
      else if (s[0] === LEFT) v += s.length > 1 ? 1.4 : 0.2;       // the left needs a guard
      else if (s[0] === ACE && s.length >= 3) v += 1.4;
      else if (s.length >= 3) v += 0.6;
      else if (s[0] === ACE && s.length === 2) v += 0.4;
    } else if (s[0] === ACE) v += [0, 0.4, 0.35, 0.25, 0.15, 0.1, 0.1][s.length]; // long aces get ruffed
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
