// The people at the table. Offsets are in tricks, on the same scale as the Strategy thresholds.

import type { Rng } from './cards';
import type { Bot } from './engine';
import { STEADY, TUNED, type Personality, type Strategy } from './strategy';

const person = (name: string, noise: number, traits: Partial<Personality> = {}): Personality =>
  ({ ...STEADY, name, noise, generosity: 0.25, ...traits });

export const PERSONALITIES: Record<string, Personality> = {
  steady: person('steady', 0.25),
  cautious: person('cautious', 0.3, { bidding: -0.4, moons: -0.2, noTrump: -0.2, defending: -0.8, generosity: 0.8 }),
  bold: person('bold', 0.35, { bidding: 0.35, moons: 0.1, noTrump: 0.1, defending: 0.3, generosity: 0, gambler: true }),
  moonshooter: person('moonshooter', 0.35, { moons: 0.4 }),
  notrumper: person('notrumper', 0.35, { noTrump: 0.6 }),
  spiteful: person('spiteful', 0.35, { spite: 0.5 }),
  stubborn: person('stubborn', 0.35, { defending: 0.5, generosity: -0.3 }),
  novice: person('novice', 0.7, { bidding: -0.4, defending: -0.4, generosity: 0.8 }),
};

/**
 * How often each personality sits down at a "mixed" table. Weighted toward caution on purpose: the
 * tuned strategy bids and defends harder than people do, and the house style described in
 * tests/helpers/randomGames.ts is mostly 4s, with most foldable hands folded or negotiated. This is
 * an educated guess, not a fit to recorded games — see "How real is this?" in docs/bot-strategy.md.
 */
const MIX: Array<[string, number]> = [
  ['cautious', 60], ['steady', 11], ['novice', 12], ['spiteful', 5], ['bold', 3], ['stubborn', 5],
  ['moonshooter', 2], ['notrumper', 2],
];

export type TableName = 'mixed' | keyof typeof PERSONALITIES;

/** Seat four bots: all one personality, or a fresh random draw for `mixed`. */
export function seatTable(table: TableName, rng: Rng, strategy: Strategy = TUNED): Bot[] {
  if (table !== 'mixed' && !PERSONALITIES[table]) {
    throw new Error(`Unknown table "${table}". Try: mixed, ${Object.keys(PERSONALITIES).join(', ')}`);
  }
  const total = MIX.reduce((sum, [, w]) => sum + w, 0);
  return [0, 1, 2, 3].map(() => {
    let name = table as string;
    if (table === 'mixed') {
      let r = rng() * total;
      name = MIX[MIX.length - 1][0];
      for (const [n, w] of MIX) { r -= w; if (r < 0) { name = n; break; } }
    }
    return { strategy, personality: PERSONALITIES[name] };
  });
}
