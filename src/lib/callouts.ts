// The two hands worth shouting about, worked out from the encoded hand so every device agrees.
import { decodeHand, isHandComplete } from './gameState';

/** Not a throw-in or a fold. (A throw-in is complete, and decodes with made-up defaults.) */
const wasPlayed = (hand: string): boolean => isHandComplete(hand) && hand[1] !== '0' && hand[4] === 'P';

/** A 4 the defenders chose to play, taking nothing. Clubs don't count: they had no choice. */
export function isBigFour(hand: string): boolean {
  if (!wasPlayed(hand)) return false;
  const { bid, trump, tricks } = decodeHand(hand);
  return (bid === 4 || bid === 'P') && trump !== 'C' && tricks === 0;
}

/** A double moon that was played and lost. */
export function isDoubleMoonSet(hand: string): boolean {
  if (!wasPlayed(hand)) return false;
  const { bid, tricks } = decodeHand(hand);
  return bid === 'D' && tricks > 0;
}
