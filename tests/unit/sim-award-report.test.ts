// The award report re-derives the number behind each award so it can ask "what if the cutoff were N?".
// These tests keep that copy honest against the production rules, using realistic simulated games.

import { describe, it, expect } from 'vitest';
import { evaluateAward, gameAwards, seriesAwards } from '@/lib/pepper-awards';
import { seededRng } from '@/lib/awardRng';
import { METRICS, runAwardReport, sampleAwardData, type Scope } from '@/sim/awardReport';
import { seatTable } from '@/sim/personalities';

/** Awards that have no numeric cutoff to explore. */
const NO_CUTOFF = ['clutch_player', 'cut_to_the_quick'];

describe('sim award metrics', () => {
  it('cover every award that has a cutoff', () => {
    const missing = [...gameAwards, ...seriesAwards]
      .filter(a => !METRICS[a.id] && !NO_CUTOFF.includes(a.id)).map(a => a.id);
    expect(missing).toEqual([]);
  });

  it.each([['game', gameAwards, 1500], ['series', seriesAwards, 600]] as const)(
    'agree with evaluateAward on every %s', (scope: Scope, awards, n) => {
      const rng = seededRng(77);
      const disagreements = new Set<string>();
      for (let i = 0; i < n; i++) {
        const { data } = sampleAwardData(scope, seatTable('mixed', rng), rng);
        for (const a of awards) {
          const m = METRICS[a.id];
          if (!m) continue;
          const reached = m.value(data) >= m.current;
          const given = evaluateAward(a, data) !== null;
          // Reaching the cutoff but tying for the lead legitimately yields nothing for some awards.
          if (reached !== given && !(m.withheldOnTie && reached)) disagreements.add(a.id);
        }
      }
      expect([...disagreements]).toEqual([]);
    }, 30_000); // simulating this many games can pass the default 5 s on a busy machine
});

describe('sim award report', () => {
  it('reports rates consistent with the selection rules', () => {
    const r = runAwardReport({ scope: 'game', samples: 500, seed: 3, seat: rng => seatTable('mixed', rng) });
    expect(r.rows).toHaveLength(gameAwards.length);
    for (const row of r.rows) {
      expect(row.shown).toBeLessThanOrEqual(row.earned);
      const rates = row.curve.map(c => c.rate);
      expect(rates).toEqual([...rates].sort((a, b) => b - a)); // stricter cutoff, never commoner
    }
    // At least one award is shown in every bucket somebody earned; the rest fill empty slots.
    for (const bucket of ['team', 'player', 'dubious'] as const) {
      const shown = r.rows.filter(x => x.bucket === bucket).reduce((s, x) => s + x.shown, 0);
      expect(shown).toBeGreaterThanOrEqual(1 - r.empty[bucket] - 1e-9);
    }
    expect(r.allThree).toBeGreaterThan(0.95);
  });
});
