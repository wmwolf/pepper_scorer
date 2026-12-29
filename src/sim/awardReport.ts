// Award QA: simulate many games (or series) and report how often each award is earned, how often it
// is shown, and how often it WOULD be earned at other thresholds.
//
// "Earned" and "shown" run the production `evaluateAward` / `select*Awards` untouched. The threshold
// curves need the quantity behind each award, so METRICS re-derives it. A unit test checks that every
// metric agrees with `evaluateAward` at the current threshold; if an award's rule changes, that test
// fails until its entry here is updated.

/* eslint-disable no-unused-vars -- the base rule misreads parameter names in function types */
import { calculateScore, decodeHand, isPepperRound } from '../lib/gameState';
import {
  evaluateAward, gameAwards, isDubiousAward, selectGameAwards, selectSeriesAwards, seriesAwards,
  type AwardDefinition,
} from '../lib/pepper-awards';
import { aggregateSeriesAwardData, trackAwardData, type AwardTrackingData, type PlayerStats } from '../lib/statistics-util';
import { rngFromHands, seededRng } from '../lib/awardRng';
import type { Rng } from './cards';
import { playGame, playSeries, type Bot } from './engine';

export type Scope = 'game' | 'series';

interface Metric {
  /** What the number means, e.g. "sets by one team". */
  label: string;
  /** Today's cutoff: the award needs metric >= current. */
  current: number;
  /** Cutoffs worth comparing. */
  candidates: number[];
  /** Best value anyone reached; -Infinity if the award's other conditions fail. */
  value: (_d: AwardTrackingData) => number;
  /** The production rule also withholds the award on a tie, so it fires a little less often. */
  withheldOnTie?: boolean;
}

const NONE = -Infinity;
const players = (d: AwardTrackingData): PlayerStats[] => Object.values(d.playerStats);
const maxOf = (xs: number[]): number => xs.reduce((a, b) => Math.max(a, b), NONE);
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

interface BidHand { seat: number; team: number; bid: number | string; trump: string; folded: boolean; tricks: number; points: number; pepper: boolean }

/** Every hand somebody bid on, decoded once. Pepper hands are judged by index, as production does. */
function bidHands(d: AwardTrackingData): BidHand[] {
  const out: BidHand[] = [];
  d.hands.forEach((code, i) => {
    if (code.length !== 6) return;
    const h = decodeHand(code);
    const team = (h.bidWinner - 1) % 2;
    out.push({
      seat: h.bidWinner, team, bid: h.bid, trump: h.trump, folded: h.decision === 'F',
      tricks: h.tricks, points: calculateScore(code)[team], pepper: isPepperRound(i),
    });
  });
  return out;
}

const perSeat = (d: AwardTrackingData, test: (_h: BidHand) => boolean): number[] => {
  const n = [0, 0, 0, 0];
  for (const h of bidHands(d)) if (test(h)) n[h.seat - 1]++;
  return n;
};
const perTeam = (d: AwardTrackingData, count: (_h: BidHand) => [team: number, n: number]): number[] => {
  const n = [0, 0];
  for (const h of bidHands(d)) { const [t, k] = count(h); n[t] += k; }
  return n;
};
/** Best team by its weaker partner: seats 1 & 3 vs 2 & 4. */
const weakerPartner = (v: number[]): number => Math.max(Math.min(v[0], v[2]), Math.min(v[1], v[3]));
const isMoon = (h: BidHand): boolean => h.bid === 'M' || h.bid === 'D';
/** Went set on a bid the player chose to make, i.e. not a forced pepper bid. */
const isUnforcedFailure = (h: BidHand): boolean => h.bid !== 'P' && h.points < 0;
const stdDev = (xs: number[]): number => {
  const m = sum(xs) / xs.length;
  return Math.sqrt(sum(xs.map(x => (x - m) ** 2)) / xs.length);
};
const emptyFolds = (d: AwardTrackingData): number =>
  maxOf(perTeam(d, h => [1 - h.team, h.folded && h.tricks === 0 ? 1 : 0]));
/** The losing team's lead after each hand of a single game (negative = behind). */
const loserLeads = (d: AwardTrackingData): number[] => {
  const w = d.winningTeam;
  if (w === null || w === undefined) return [];
  let lead = 0;
  return d.hands.filter(code => code.length === 6).map(code => {
    const s = calculateScore(code);
    return (lead += s[1 - w] - s[w]);
  });
};
const failedNoTrump = (p: PlayerStats): number => p.trumpBids.N.attempts - p.trumpBids.N.successes;

export const METRICS: Record<string, Metric> = {
  // --- Game ---
  defensive_fortress: {
    label: 'bidders set by one team', current: 4, candidates: [2, 3, 4, 5, 6], withheldOnTie: true,
    value: d => maxOf(perTeam(d, h => [1 - h.team, h.points < 0 ? 1 : 0])),
  },
  bid_specialists: {
    label: 'bids by a team that makes >=87.5%', current: 4, candidates: [4, 5, 6, 7, 8],
    value: d => {
      const bids = perTeam(d, h => [h.team, h.pepper ? 0 : 1]);
      const made = perTeam(d, h => [h.team, !h.pepper && h.points >= 0 ? 1 : 0]);
      return maxOf(bids.map((n, t) => (n > 0 && made[t] / n >= 0.875 ? n : NONE)));
    },
  },
  remember_the_time: {
    label: 'deficit overcome by the winner', current: 30, candidates: [15, 20, 25, 30, 35],
    value: d => (d.winningTeam === null || d.winningTeam === undefined
      ? NONE : Object.values(d.teamStats)[d.winningTeam].maxDeficit),
  },
  dynamic_duo: {
    label: "weaker partner's net points", current: 10, candidates: [6, 8, 10, 12, 15],
    value: d => weakerPartner(players(d).map(p => p.netPoints)),
  },
  great_minds: {
    label: "weaker partner's calls of the shared favourite", current: 3, candidates: [2, 3, 4],
    value: d => {
      // A player may have several equally favored trumps.
      const fav = players(d).map(p => {
        const n = maxOf(Object.values(p.trumpBids).map(r => r.attempts));
        return { n, trumps: Object.keys(p.trumpBids).filter(t => n > 0 && p.trumpBids[t].attempts === n) };
      });
      return maxOf([0, 1].map(t => (fav[t].trumps.some(x => fav[t + 2].trumps.includes(x))
        ? Math.min(fav[t].n, fav[t + 2].n) : NONE)));
    },
  },
  misery_loves_company: {
    label: "luckier partner's non-pepper sets", current: 2, candidates: [1, 2, 3],
    value: d => weakerPartner(perSeat(d, h => !h.pepper && h.points < 0)),
  },
  brick_wall: {
    label: 'tricks taken on defense', current: 6, candidates: [4, 5, 6],
    value: d => maxOf(bidHands(d).filter(h => !h.folded).map(h => h.tricks)),
  },
  steamroller: {
    label: 'winning margin', current: 30, candidates: [20, 25, 30, 35, 40],
    value: d => -(loserLeads(d).at(-1) ?? Infinity),
  },
  flawless: {
    label: 'bids by a player who made them all', current: 5, candidates: [4, 5, 6, 7],
    value: d => {
      const all = perSeat(d, () => true);
      const set = perSeat(d, h => h.points < 0);
      return maxOf(all.map((n, i) => (set[i] === 0 ? n : NONE)));
    },
  },
  trump_master: {
    label: 'suited bids by a player making 70%+', current: 5, candidates: [3, 4, 5, 6, 7],
    value: d => maxOf(players(d).map(p => {
      const suited = Object.entries(p.trumpBids).filter(([s]) => s !== 'N').map(([, r]) => r);
      const attempts = sum(suited.map(r => r.attempts));
      return attempts > 0 && sum(suited.map(r => r.successes)) / attempts >= 0.7 ? attempts : NONE;
    })),
  },
  bid_royalty: {
    label: 'bids won by one player', current: 6, candidates: [3, 5, 6, 7, 8], withheldOnTie: true,
    value: d => maxOf(players(d).map(p => p.bidsWon)),
  },
  honeypot: {
    label: 'Big Fours by one player', current: 1, candidates: [1, 2, 3],
    value: d => maxOf(players(d).map(p => p.bigFours)),
  },
  shoot_for_the_moons: {
    label: 'moons made by one player', current: 2, candidates: [1, 2, 3],
    value: d => maxOf(perSeat(d, h => isMoon(h) && h.points >= 0)),
  },
  footprints_in_the_sand: {
    label: "leader's % of the winners' net points", current: 75, candidates: [60, 75, 90, 100, 125],
    value: d => {
      if (d.winningTeam === null || d.winningTeam === undefined) return NONE;
      const [a, b] = players(d).filter(p => p.team === d.winningTeam).map(p => p.netPoints);
      return a + b > 0 ? (100 * Math.max(a, b)) / (a + b) : NONE;
    },
  },
  overreaching: {
    label: 'failed unforced bids averaging 5+', current: 2, candidates: [1, 2, 3, 4],
    value: d => {
      const failed = perSeat(d, isUnforcedFailure);
      const lost = [0, 0, 0, 0];
      for (const h of bidHands(d)) if (isUnforcedFailure(h)) lost[h.seat - 1] -= h.points;
      return maxOf(failed.map((n, i) => (n > 0 && lost[i] / n >= 5 ? n : NONE)));
    },
  },
  false_confidence: {
    label: 'failed no-trump bids by one player', current: 2, candidates: [1, 2, 3],
    value: d => maxOf(players(d).map(failedNoTrump)),
  },
  helping_hand: {
    label: 'free tricks given away by one team', current: 5, candidates: [2, 3, 4, 5, 6, 7],
    value: d => maxOf(perTeam(d, h => [h.team, h.folded ? h.tricks : 0])),
  },
  playing_it_safe: {
    label: 'made non-pepper bids, 80%+ of them 4s', current: 5, candidates: [2, 3, 4, 5],
    value: d => {
      const made = perSeat(d, h => !h.pepper && h.points >= 0);
      const fours = perSeat(d, h => !h.pepper && h.points >= 0 && h.bid === 4);
      return maxOf(made.map((n, i) => (n > 0 && fours[i] / n >= 0.8 ? n : NONE)));
    },
  },
  no_trump_no_problem: {
    label: 'no-trump bids by a player at 60%+ no trump', current: 3, candidates: [2, 3, 4, 5],
    value: d => {
      const all = perSeat(d, () => true);
      const nt = perSeat(d, h => h.trump === 'N');
      return maxOf(all.map((n, i) => (n > 0 && nt[i] / n >= 0.6 ? nt[i] : NONE)));
    },
  },
  reeks_of_weakness: {
    label: '6-bids won by one player', current: 2, candidates: [1, 2, 3],
    value: d => maxOf(perSeat(d, h => h.bid === 6)),
  },
  wallflower: {
    label: 'minus the fewest unforced bids won', current: -1, candidates: [-2, -1, 0],
    value: d => {
      const won = perSeat(d, h => h.bid !== 'P');
      return sum(won) >= 8 ? -Math.min(...won) : NONE;
    },
  },
  cold_feet: {
    label: 'folds for nothing by one team', current: 5, candidates: [4, 5, 6, 7], value: emptyFolds,
  },
  snatched_defeat: {
    label: 'lead blown by the losers', current: 15, candidates: [10, 15, 20, 25], value: d => maxOf(loserLeads(d)),
  },
  // --- Series ---
  folding_chairs: {
    label: 'folds for nothing by one team', current: 10, candidates: [8, 9, 10, 11, 12], value: emptyFolds,
  },
  defensive_specialists: {
    label: "better team's % of successful defenses", current: 50, candidates: [40, 50, 55, 60, 65, 70],
    value: d => maxOf(Object.values(d.teamStats).map(t => (t.totalDefenses >= 5 ? 100 * t.defensiveSuccessRate : NONE))),
  },
  bid_bullies: {
    label: 'made bids of 6+ by one team', current: 3, candidates: [2, 3, 4, 5, 6], withheldOnTie: true,
    value: d => maxOf(Object.values(d.teamStats).map(t => t.highValueBids.successes)),
  },
  streak_masters: {
    label: 'consecutive scoring hands', current: 4, candidates: [4, 6, 8, 10, 12], withheldOnTie: true,
    value: d => maxOf(Object.values(d.teamStats).map(t => t.longestStreak)),
  },
  series_mvp: {
    label: "top player's net points", current: 1, candidates: [1, 20, 30, 40, 50], withheldOnTie: true,
    value: d => maxOf(players(d).map(p => p.netPoints)),
  },
  suit_specialist: {
    label: '% made in a suit bid 5+ times', current: 70, candidates: [70, 80, 90, 100],
    value: d => maxOf(players(d).flatMap(p => Object.entries(p.trumpBids)
      .map(([s, r]) => (s !== 'N' && r.attempts >= 5 ? (100 * r.successes) / r.attempts : NONE)))),
  },
  pepper_perfect: {
    label: 'pepper sets by a player who never failed one', current: 2, candidates: [1, 2, 3, 4],
    value: d => maxOf(players(d).map(({ pepperRoundBids: b }) =>
      (b.attempts > 0 && b.attempts === b.successes ? b.opponents_set : NONE))),
  },
  moon_struck: {
    label: 'moons failed by one player', current: 2, candidates: [1, 2, 3],
    value: d => maxOf(players(d).map(p => p.failedBidValues.filter(v => v === 7 || v === 14).length)),
  },
  punching_bag: {
    label: 'times shut out defending a foldable 4 or 5', current: 2, candidates: [2, 3, 4, 5],
    value: d => maxOf(perTeam(d, h =>
      [1 - h.team, !h.folded && h.trump !== 'C' && h.tricks === 0 && [4, 5, 'P'].includes(h.bid) ? 1 : 0])),
  },
  feast_or_famine: {
    label: 'std dev of points per bid (4+ bids)', current: 6, candidates: [5, 6, 7, 8, 9],
    value: d => maxOf(players(d).map(p => (p.pointsPerBid.length >= 4 ? stdDev(p.pointsPerBid) : NONE))),
  },
  moonshot: {
    label: 'moons made by one player', current: 2, candidates: [1, 2, 3, 4],
    value: d => maxOf(perSeat(d, h => isMoon(h) && h.points > 0)),
  },
  big_talker: {
    label: 'failed unforced bids by one player', current: 3, candidates: [3, 4, 5, 6, 7],
    value: d => maxOf(perSeat(d, isUnforcedFailure)),
  },
  shoat: {
    label: 'net points in the red', current: 1, candidates: [1, 5, 10, 15, 20],
    value: d => maxOf(players(d).map(p => -p.netPoints)),
  },
};

export interface AwardRow {
  award: AwardDefinition;
  bucket: 'team' | 'player' | 'dubious';
  /** Fraction of games (or series) in which someone qualifies. */
  earned: number;
  /** Fraction in which the award is actually displayed. */
  shown: number;
  /** Fraction that would reach each candidate cutoff (ties not deducted). */
  curve: Array<{ cutoff: number; rate: number }>;
  metric?: Metric;
}

/** How the table played, to compare with real games. Fractions of non-throw-in hands. */
export interface TableStyle {
  handsPerGame: number;
  throwInsPerGame: number;
  /** Share of post-pepper bids at each level: 4, 5, 6, M, D. */
  bids: Record<string, number>;
  trumps: Record<string, number>;
  folded: number;
  /** Folded with free tricks granted (a subset of `folded`). */
  negotiated: number;
  biddersSet: number;
  defendersSet: number;
}

export interface AwardReport {
  scope: Scope;
  samples: number;
  style: TableStyle;
  /** Fraction of samples in which nobody earned anything in each bucket (another award fills in). */
  empty: Record<'team' | 'player' | 'dubious', number>;
  /** Fraction of samples that show all three awards. */
  allThree: number;
  rows: AwardRow[];
}

const bucketOf = (a: AwardDefinition): AwardRow['bucket'] => (isDubiousAward(a.id) ? 'dubious' : a.type);

/** Award data for one simulated game or series, built by the same calls `game.ts` makes. */
export function sampleAwardData(scope: Scope, bots: Bot[], rng: Rng): { data: AwardTrackingData; games: string[][] } {
  if (scope === 'game') {
    const { manager: m } = playGame(bots, rng);
    const data = trackAwardData(m.state.hands, m.state.players, m.state.teams, m.getScores(), m.getWinner());
    return { data, games: [m.state.hands] };
  }
  const { manager: m, games } = playSeries(bots, rng);
  const { completedGames, players: names, teams, seriesWinner, seriesScores } = m.state;
  const data = aggregateSeriesAwardData(completedGames ?? [], names, teams, seriesWinner ?? null, seriesScores);
  return { data, games: games.map(g => g.hands.map(h => h.code)) };
}

function describeStyle(codes: string[][]): TableStyle {
  const all = codes.flat();
  const bid = all.filter(c => c.length === 6);
  const open = bid.filter(c => c[2] !== 'P');
  const share = (list: string[], at: number, keys: string) => Object.fromEntries(
    [...keys].map(k => [k, list.filter(c => c[at] === k).length / Math.max(1, list.length)]));
  const rate = (test: (_c: string) => boolean) => bid.filter(test).length / Math.max(1, bid.length);
  return {
    handsPerGame: all.length / codes.length,
    throwInsPerGame: (all.length - bid.length) / codes.length,
    bids: share(open, 2, '456MD'),
    trumps: share(bid, 3, 'CDSHN'),
    folded: rate(c => c[4] === 'F'),
    negotiated: rate(c => c[4] === 'F' && c[5] !== '0'),
    biddersSet: rate(c => calculateScore(c)[(Number(c[1]) - 1) % 2] < 0),
    defendersSet: rate(c => c[4] === 'P' && c[5] === '0'),
  };
}

export function runAwardReport(opts: {
  scope: Scope; samples: number; seed: number; seat: (_rng: Rng) => Bot[];
}): AwardReport {
  const rng = seededRng(opts.seed);
  const awards = opts.scope === 'game' ? gameAwards : seriesAwards;
  const select = opts.scope === 'game' ? selectGameAwards : selectSeriesAwards;
  const earned: Record<string, number> = {};
  const shown: Record<string, number> = {};
  const curves: Record<string, number[]> = {};
  for (const a of awards) {
    earned[a.id] = 0;
    shown[a.id] = 0;
    curves[a.id] = (METRICS[a.id]?.candidates ?? []).map(() => 0);
  }
  const empty = { team: 0, player: 0, dubious: 0 };
  let allThree = 0;
  const codes: string[][] = [];

  for (let i = 0; i < opts.samples; i++) {
    const s = sampleAwardData(opts.scope, opts.seat(rng), rng);
    codes.push(...s.games);
    const missing = new Set<AwardRow['bucket']>(['team', 'player', 'dubious']);
    for (const a of awards) {
      if (evaluateAward(a, s.data)) { earned[a.id]++; missing.delete(bucketOf(a)); }
      const m = METRICS[a.id];
      if (!m) continue;
      const v = m.value(s.data);
      m.candidates.forEach((c, k) => { if (v >= c) curves[a.id][k]++; });
    }
    for (const b of missing) empty[b]++;
    const picks = select(s.data, rngFromHands(s.data.hands));
    if (picks.length === 3) allThree++;
    for (const a of picks) shown[a.id]++;
  }

  const n = opts.samples;
  return {
    scope: opts.scope,
    samples: n,
    style: describeStyle(codes),
    empty: { team: empty.team / n, player: empty.player / n, dubious: empty.dubious / n },
    allThree: allThree / n,
    rows: awards.map(award => ({
      award,
      bucket: bucketOf(award),
      earned: earned[award.id] / n,
      shown: shown[award.id] / n,
      metric: METRICS[award.id],
      curve: (METRICS[award.id]?.candidates ?? []).map((cutoff, k) => ({ cutoff, rate: curves[award.id][k] / n })),
    })),
  };
}
