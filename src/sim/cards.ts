// Cards for the Pepper simulator: a 24-card deck (9-A, four suits) with bowers.
//
// A card is an integer 0-23 = suit * 6 + rank. Everything that depends on the trump call (which suit
// a card really belongs to, how high it ranks) is precomputed per trump, because simulations ask
// these questions tens of millions of times.

import type { TrumpSuit } from '../lib/auction';

export type Card = number;
export type Rng = () => number;

export const SUITS = ['C', 'D', 'S', 'H'] as const;
export const RANKS = ['9', '10', 'J', 'Q', 'K', 'A'] as const;
export const TRUMPS: readonly TrumpSuit[] = ['C', 'D', 'S', 'H', 'N'];
export const DECK_SIZE = 24;
export const HAND_SIZE = 6;
/** Index into TRUMPS (and every per-trump table below) meaning "no trump". */
export const NO_TRUMP = 4;

const JACK = 2;
/** Same-colour partner suit: C<->S, D<->H (suits are ordered C, D, S, H). */
const sameColour = (suit: number): number => (suit + 2) % 4;

/**
 * SUIT_OF[trump][card]: the suit a card belongs to once trump is known. The left bower (jack of the
 * other suit of trump's colour) belongs to TRUMP, not to its printed suit.
 */
export const SUIT_OF: number[][] = [];
/**
 * POWER[trump][card]: rank within the card's effective suit; higher wins.
 * Side suit / no trump: 9=1, 10=2, J=3, Q=4, K=5, A=6. Trump: 9=1, 10=2, Q=4, K=5, A=6, left=7, right=8.
 */
export const POWER: number[][] = [];

for (let t = 0; t <= NO_TRUMP; t++) {
  const suits: number[] = [];
  const powers: number[] = [];
  for (let c = 0; c < DECK_SIZE; c++) {
    const suit = Math.floor(c / 6);
    const rank = c % 6;
    const isRight = t !== NO_TRUMP && rank === JACK && suit === t;
    const isLeft = t !== NO_TRUMP && rank === JACK && suit === sameColour(t);
    suits.push(isLeft ? t : suit);
    powers.push(isRight ? 8 : isLeft ? 7 : rank + 1);
  }
  SUIT_OF.push(suits);
  POWER.push(powers);
}

/** Named trump powers, so evaluation code reads like the card table. */
export const RIGHT = 8;
export const LEFT = 7;
export const ACE = 6;
export const KING = 5;
export const QUEEN = 4;

export function cardName(card: Card): string {
  return `${RANKS[card % 6]}${SUITS[Math.floor(card / 6)]}`;
}

/** Parse "JC", "10H", ... — used by tests and debugging. */
export function parseCard(name: string): Card {
  const suit = SUITS.indexOf(name.slice(-1) as (typeof SUITS)[number]);
  const rank = RANKS.indexOf(name.slice(0, -1) as (typeof RANKS)[number]);
  if (suit < 0 || rank < 0) throw new Error(`Not a Pepper card: ${name}`);
  return suit * 6 + rank;
}

export const parseHand = (names: string): Card[] => names.trim().split(/\s+/).map(parseCard);

/** In-place Fisher-Yates. */
export function shuffle(cards: Card[], rng: Rng): Card[] {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

/** Deal four six-card hands, indexed by seat - 1. */
export function deal(rng: Rng): Card[][] {
  const deck = shuffle(Array.from({ length: DECK_SIZE }, (_, i) => i), rng);
  return [0, 1, 2, 3].map(i => deck.slice(i * HAND_SIZE, (i + 1) * HAND_SIZE));
}

/** Card powers by effective suit, high to low. */
export function bySuit(hand: Card[], trump: number): number[][] {
  const suits: number[][] = [[], [], [], []];
  for (const c of hand) suits[SUIT_OF[trump][c]].push(POWER[trump][c]);
  for (const s of suits) if (s.length > 1) s.sort((a, b) => b - a);
  return suits;
}

/** The cards that may legally be played: follow the led suit if possible. */
export function legalPlays(hand: Card[], ledSuit: number | null, trump: number): Card[] {
  if (ledSuit === null) return hand;
  const suitOf = SUIT_OF[trump];
  const following = hand.filter(c => suitOf[c] === ledSuit);
  return following.length > 0 ? following : hand;
}

/** Trick-taking strength of a card given the led suit: 0 = cannot win. */
export function trickValue(card: Card, ledSuit: number, trump: number): number {
  const suit = SUIT_OF[trump][card];
  if (suit === trump) return 100 + POWER[trump][card];
  return suit === ledSuit ? POWER[trump][card] : 0;
}
