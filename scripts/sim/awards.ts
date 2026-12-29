// Award QA report. Usage: npm run sim:awards -- [--games N] [--series N] [--table NAME] [--seed N] [--json]

import { runAwardReport, type AwardReport } from '../../src/sim/awardReport';
import { PERSONALITIES, seatTable } from '../../src/sim/personalities';

const HELP = `Simulate bot games and report how often every award is earned and shown.

  --games N     single games to simulate (default 10000; 0 to skip)
  --series N    best-of-three series to simulate (default 4000; 0 to skip)
  --table NAME  who is playing: mixed (default), ${Object.keys(PERSONALITIES).join(', ')}
  --seed N      same seed, same games (default 1)
  --json        machine-readable output`;

const args = process.argv.slice(2);
const KNOWN = ['--games', '--series', '--table', '--seed'];

function fail(message: string): never {
  console.error(`${message}\n\n${HELP}`);
  process.exit(1);
}

const opts: Record<string, string> = {};
let json = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--help') { console.log(HELP); process.exit(0); }
  if (args[i] === '--json') { json = true; continue; }
  if (!KNOWN.includes(args[i])) fail(`Unknown option ${args[i]}`);
  if (args[i + 1] === undefined) fail(`${args[i]} needs a value`);
  opts[args[i]] = args[++i];
}
const num = (name: string, fallback: number): number => {
  const v = Number(opts[name] ?? fallback);
  if (!Number.isInteger(v) || v < 0) fail(`${name} must be a whole number`);
  return v;
};
const games = num('--games', 10000);
const series = num('--series', 4000);
const seed = num('--seed', 1);
const table = opts['--table'] ?? 'mixed';
if (table !== 'mixed' && !PERSONALITIES[table]) fail(`Unknown table ${table}`);

const pct = (x: number): string => (x > 0 && x < 0.001 ? '<0.1%' : `${(100 * x).toFixed(1)}%`);

function print(r: AwardReport): void {
  const unit = r.scope === 'game' ? 'games' : 'series';
  console.log(`\n${r.samples} ${unit}, table "${table}"`);
  const t = r.style;
  const mix = (m: Record<string, number>): string => Object.entries(m).map(([k, v]) => `${k} ${pct(v)}`).join('  ');
  console.log(`  per game: ${t.handsPerGame.toFixed(1)} hands, ${t.throwInsPerGame.toFixed(2)} throw-ins`);
  console.log(`  bids after the pepper round: ${mix(t.bids)}`);
  console.log(`  trump: ${mix(t.trumps)}`);
  console.log(`  folded ${pct(t.folded)} (with free tricks ${pct(t.negotiated)}), bidders set ${pct(t.biddersSet)}, defenders set ${pct(t.defendersSet)}`);
  console.log(`  all three awards shown: ${pct(r.allThree)}`);
  console.log(`  nothing to show: team ${pct(r.empty.team)}, player ${pct(r.empty.player)}, dubious ${pct(r.empty.dubious)}\n`);
  console.log(`${'award'.padEnd(24)}${'earned'.padStart(8)}${'shown'.padStart(8)}   rate at each cutoff ([current])`);
  for (const bucket of ['team', 'player', 'dubious'] as const) {
    console.log(`-- ${bucket}`);
    const rows = r.rows.filter(x => x.bucket === bucket).sort((a, b) => b.earned - a.earned);
    for (const row of rows) {
      const curve = row.curve.map(({ cutoff, rate }) =>
        (cutoff === row.metric?.current ? `[${cutoff}: ${pct(rate)}]` : `${cutoff}: ${pct(rate)}`)).join('  ');
      const label = row.metric ? `${row.metric.label} — ${curve}` : '(no threshold)';
      console.log(`${row.award.id.padEnd(24)}${pct(row.earned).padStart(8)}${pct(row.shown).padStart(8)}   ${label}`);
    }
  }
}

const reports: AwardReport[] = [];
if (games > 0) reports.push(runAwardReport({ scope: 'game', samples: games, seed, seat: rng => seatTable(table, rng) }));
if (series > 0) reports.push(runAwardReport({ scope: 'series', samples: series, seed, seat: rng => seatTable(table, rng) }));
if (json) {
  console.log(JSON.stringify(reports.map(r => ({
    ...r,
    rows: r.rows.map(({ award, bucket, earned, shown, curve, metric }) =>
      ({ id: award.id, bucket, earned, shown, current: metric?.current, curve })),
  })), null, 2));
} else reports.forEach(print);
