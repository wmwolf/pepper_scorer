// Try a strategy change: npm run sim:match -- '{"stay":[2,2,1.5,1.5,1]}' [pairs]
// Plays TUNED-with-your-changes against TUNED on duplicate deals and reports the win rate.

import { playMatch } from '../../src/sim/match';
import { TUNED, type Strategy } from '../../src/sim/strategy';

const [json, pairsArg = '8000'] = process.argv.slice(2);
if (!json) {
  console.error(`Usage: npm run sim:match -- '{"<setting>": <value>}' [pairs]\n\nCurrent settings:\n${JSON.stringify(TUNED, null, 1)}`);
  process.exit(1);
}
const changes = JSON.parse(json) as Partial<Strategy>;
for (const [k, v] of Object.entries(changes)) {
  const now = TUNED[k as keyof Strategy];
  if (now === undefined) throw new Error(`Unknown setting "${k}"`);
  if (Array.isArray(now) && (!Array.isArray(v) || v.length !== now.length)) throw new Error(`"${k}" needs ${now.length} values`);
}
const pairs = Number(pairsArg);
if (!Number.isInteger(pairs) || pairs < 1) throw new Error('pairs must be a positive whole number');
const r = playMatch({ ...TUNED, ...changes }, TUNED, { pairs, seed: 1 });
console.log(`Your version wins ${(100 * r.winRate).toFixed(1)}% ± ${(100 * r.standardError).toFixed(1)} of ${2 * pairs} games, average margin ${r.margin.toFixed(2)}`);
