// How practice mode names cards, suits and bids.

import { LEFT, NO_TRUMP, POWER, RIGHT, SUIT_OF, type Card } from '../sim/cards';

const RANK_WORDS = ['nine', 'ten', 'jack', 'queen', 'king', 'ace'];
export const RANK_SHORT = ['9', '10', 'J', 'Q', 'K', 'A'];
export const SUIT_WORDS = ['clubs', 'diamonds', 'spades', 'hearts'];
/** "heart", for one card. */
export const SUIT_WORD = SUIT_WORDS.map(w => w.slice(0, -1));
export const TRUMP_WORDS = [...SUIT_WORDS, 'no trump'];
/** U+FE0E asks for the plain glyph rather than an emoji. */
export const SUIT_SIGNS = ['♣\uFE0E', '♦\uFE0E', '♠\uFE0E', '♥\uFE0E'];

/** By bid level: 4, 5, 6, moon, double moon. */
export const BID_WORDS = ['4', '5', '6', 'moon', 'double moon'];
export const TRICKS_NEEDED = [4, 5, 6, 6, 6];
export const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];

export const printedSuit = (card: Card): number => Math.floor(card / 6);
export const isRed = (suit: number): boolean => suit % 2 === 1;

/** "Right" or "Left" for a bower, else null. */
export function bower(card: Card, trump: number | null): 'Right' | 'Left' | null {
  if (trump === null || trump === NO_TRUMP || SUIT_OF[trump][card] !== trump) return null;
  return POWER[trump][card] === RIGHT ? 'Right' : POWER[trump][card] === LEFT ? 'Left' : null;
}

/** "ace of spades" or "left bower (jack of clubs)". */
export function cardWords(card: Card, trump: number | null = null): string {
  const plain = `${RANK_WORDS[card % 6]} of ${SUIT_WORDS[printedSuit(card)]}`;
  const b = bower(card, trump);
  return b ? `${b.toLowerCase()} bower (${plain})` : plain;
}

export const aBid = (level: number): string => `a ${BID_WORDS[level]}`;
export const plural = (n: number, noun: string): string => `${NUMBER_WORDS[n] ?? n} ${noun}${n === 1 ? '' : 's'}`;
export const list = (parts: string[]): string => (
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);
export const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
