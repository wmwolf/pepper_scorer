// Table talk: what defenders tell each other before deciding to stay, ask or fold.
//
// The whole vocabulary is a count of stops: "one on" (in trump), "one off" (a side suit), and "long"
// for the doubtful ones, as in "one off and one long off". Suits are never named. What counts as
// long is a matter of temperament, so `reach` shifts it; a real on-suit stop is never in doubt,
// and neither is a lone side ace: a good stop, though not enough to stay on by itself.

import { ACE, KING, LEFT, NO_TRUMP, QUEEN, RIGHT, bySuit, type Card } from './cards';

export interface Talk { on: number; longOn: number; off: number; longOff: number }

export const NOTHING: Talk = { on: 0, longOn: 0, off: 0, longOff: 0 };

/** Stops you can bank on: the right, a guarded left, ace three deep, king four deep. */
export function sureStops(trumps: number[]): number {
  const n = trumps.length;
  if (trumps[0] === RIGHT) return trumps[1] === LEFT ? 2 : 1;
  const guards = trumps[0] === LEFT ? 1 : trumps[0] === ACE ? 2 : trumps[0] === KING ? 3 : Infinity;
  return n > guards ? 1 : 0;
}

/** Enough to beat a double moon whatever happens: a sure trump stop, or all four aces in no trump. */
export function isBulletproof(hand: Card[], trump: number): boolean {
  const suits = bySuit(hand, trump);
  return trump === NO_TRUMP ? suits.filter(s => s[0] === ACE).length === 4 : sureStops(suits[trump]) > 0;
}

/** Say it plainly from this confidence up; from LONG up it is "long"; below that, keep quiet. */
const PLAIN = 0.7;
const LONG = 0.3;

/** How sure an ordinary player is of each holding, by length (index 1 = alone). 1 = sure at any temperament. */
const TRUMP_ACE = [0, 0.1, 0.4];
const TRUMP_KING = [0, 0, 0.1, 0.5];
const TRUMP_QUEEN = [0, 0, 0, 0.3, 0.6];
const SIDE_ACE = [0, 1, 0.9, 0.65, 0.35, 0.2, 0.2];
const SIDE_KING = [0, 0.05, 0.7, 0.25, 0.1, 0.1, 0.1];
const SIDE_QUEEN = [0, 0, 0, 0.35, 0.1, 0.1, 0.1];
const NT_ACE = [0, 1, 1, 0.9, 0.65, 0.5, 0.5];
const NT_KING = [0, 0.2, 0.8, 0.4, 0.2, 0.2, 0.2];
const NT_QUEEN = [0, 0, 0.05, 0.4, 0.2, 0.2, 0.2];

const confidence = (suit: number[], ace: number[], king: number[], queen: number[]): number => {
  const table = suit[0] === ACE ? ace : suit[0] === KING ? king : suit[0] === QUEEN ? queen : null;
  return table?.[suit.length] ?? 0;
};

/** What a player announces. `reach` is how generously they read a doubtful stop (0 = ordinary). */
export function announce(hand: Card[], trump: number, reach = 0): Talk {
  const talk = { ...NOTHING };
  bySuit(hand, trump).forEach((suit, i) => {
    if (suit.length === 0) return;
    const isTrump = i === trump;
    if (isTrump) {
      talk.on = sureStops(suit);
      if (talk.on > 0) return;
    }
    const sure = isTrump ? confidence(suit, TRUMP_ACE, TRUMP_KING, TRUMP_QUEEN)
      : trump === NO_TRUMP ? confidence(suit, NT_ACE, NT_KING, NT_QUEEN)
        : confidence(suit, SIDE_ACE, SIDE_KING, SIDE_QUEEN);
    if (sure === 0) return;
    if (!isTrump && (sure === 1 || sure + reach >= PLAIN)) talk.off++;
    else if (sure + reach >= LONG) talk[isTrump ? 'longOn' : 'longOff']++;
  });
  return talk;
}

/**
 * What partner takes it to be worth, in stops. In no trump, stops crowded into one hand are worth less: while the
 * bidder runs a suit, that player has to throw some away.
 */
export function hear(talk: Talk, trump: number): number {
  return trump === NO_TRUMP
    ? talk.off + 0.5 * talk.longOff - 0.25 * Math.max(0, talk.off + talk.longOff - 1)
    : 1.5 * talk.on + 0.5 * talk.longOn + 0.5 * talk.off + 0.25 * talk.longOff;
}

/**
 * What my own hand is worth in no trump, where I can see what the stops are. An ace is a stop whatever happens. A king
 * needs a guard kept with it, so it counts for less, and each further king for less still.
 */
export function ownStops(hand: Card[]): number {
  let total = 0;
  let kings = 0;
  for (const suit of bySuit(hand, NO_TRUMP)) {
    const sure = confidence(suit, NT_ACE, NT_KING, NT_QUEEN);
    if (sure >= PLAIN) total += suit[0] === ACE ? 1 : 0.7 - 0.2 * Math.min(1, kings++);
    else if (sure >= LONG) total += 0.5;
  }
  return total;
}

/** The most that side stops count for against a trump suit. The bidder can ruff, so without a hope in trump, more of them hardly help. */
const SIDE_ONLY = 1.75;

/** Both defenders' stops, added up. */
export function combined(talks: Talk[], trump: number): number {
  const total = talks.reduce((sum, t) => sum + hear(t, trump), 0);
  return trump !== NO_TRUMP && talks.every(t => t.on + t.longOn === 0) ? Math.min(SIDE_ONLY, total) : total;
}

/** "One on and one long off." */
export function say(talk: Talk, trump: number | null = null): string {
  const count = ['no', 'one', 'two', 'three', 'four'];
  const stops = (n: number, kind: string) => `${count[n]} ${kind}stop${n === 1 ? '' : 's'}`;
  // With no trump there is no "on" or "off": a stop is just a stop.
  const parts = (trump === NO_TRUMP ? [
    talk.off && stops(talk.off, ''), talk.longOff && (talk.off ? `${count[talk.longOff]} long` : stops(talk.longOff, 'long ')),
  ] : [
    talk.on && `${count[talk.on]} on`, talk.longOn && `${count[talk.longOn]} long on`,
    talk.off && `${count[talk.off]} off`, talk.longOff && `${count[talk.longOff]} long off`,
  ]).filter((p): p is string => Boolean(p));
  if (parts.length === 0) return 'Nothing.';
  const text = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}
