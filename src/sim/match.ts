// Strategy A vs strategy B, duplicate-style: every sequence of deals is played twice with the teams
// swapped, so card luck largely cancels and small differences in strategy show up.

import { calculateScore } from '../lib/gameState';
import { seededRng } from '../lib/awardRng';
import { deal } from './cards';
import { playHand, type Bot } from './engine';
import { STEADY, type Personality, type Strategy } from './strategy';

export interface MatchResult {
  /** Fraction of games won by A, with its standard error. */
  winRate: number;
  standardError: number;
  /** A's average winning margin in points. */
  margin: number;
}

/** One game on a fixed sequence of deals; returns the final scores. */
function playFixedDeals(bots: Bot[], seed: number): [number, number] {
  const score: [number, number] = [0, 0];
  for (let i = 0; i < 200; i++) {
    const hands = deal(seededRng(seed * 1000 + i));
    const rec = playHand(bots, (i % 4) + 1, i, score, seededRng(seed * 1000 + 500 + i), hands);
    const [a, b] = calculateScore(rec.code);
    score[0] += a;
    score[1] += b;
    if ((score[0] >= 42 || score[1] >= 42) && score[0] !== score[1]) return score;
  }
  throw new Error('Match game did not finish');
}

export function playMatch(
  a: Strategy, b: Strategy, opts: { pairs: number; seed: number; personality?: Personality },
): MatchResult {
  const personality = opts.personality ?? STEADY;
  const A: Bot = { strategy: a, personality };
  const B: Bot = { strategy: b, personality };
  let wins = 0;
  let squares = 0;
  let margin = 0;
  for (let g = 0; g < opts.pairs; g++) {
    const home = playFixedDeals([A, B, A, B], opts.seed + g);
    const away = playFixedDeals([B, A, B, A], opts.seed + g);
    const won = ((home[0] > home[1] ? 1 : 0) + (away[1] > away[0] ? 1 : 0)) / 2;
    wins += won;
    squares += won * won;
    margin += home[0] - home[1] + away[1] - away[0];
  }
  const winRate = wins / opts.pairs;
  return {
    winRate,
    standardError: Math.sqrt((squares / opts.pairs - winRate * winRate) / opts.pairs),
    margin: margin / opts.pairs / 2,
  };
}
