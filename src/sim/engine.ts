// Plays complete hands, games and series of Pepper with four bot players.
//
// Every hand is really dealt, bid, exchanged, negotiated and (when nobody folds) played trick by
// trick. Results go through the production GameManager one `addHandPart` at a time, so scoring, dealer
// rotation and game end are the app's own code and the output is exactly what the app would store.

import { GameManager, calculateScore, isPepperRound } from '../lib/gameState';
import { deal, type Card, type Rng } from './cards';
import { decide, type Bot, type Plans } from './bots';
import { act, handCode, nextDecision, startHand, teamOf, viewFor, type HandState } from './hand';

export type { Bot };

/** A finished hand; `code` is the app's encoding. */
export interface HandRecord {
  code: string;
  /** Seat 1-4, or 0 for a throw-in. */
  bidder: number;
  level: number;
  trump: number;
  state: HandState;
}

/** Play one hand with a bot in every seat. */
export function playHand(
  bots: Bot[], dealer: number, handIndex: number, scores: [number, number], rng: Rng,
  hands: Card[][] = deal(rng),
): HandRecord {
  const state = startHand(dealer, isPepperRound(handIndex), hands);
  const plans: Plans = {};
  for (let d = nextDecision(state); d; d = nextDecision(state)) {
    act(state, decide(d, viewFor(state, d.seat), bots[d.seat - 1], scores, rng, plans));
  }
  return { code: handCode(state), bidder: state.bidder, level: state.level, trump: state.trump ?? -1, state };
}

/** Feed one completed hand to the manager the way the UI does, a part at a time. */
export function enterHand(m: GameManager, code: string): void {
  const inProgress = m.getCurrentHand();
  if (!inProgress) m.addHandPart(code[0]);
  else if (inProgress !== code[0]) throw new Error(`Dealer mismatch: ${inProgress} vs ${code}`);
  for (const part of code.slice(1)) m.addHandPart(part);
}

export interface GameRecord {
  manager: GameManager;
  hands: HandRecord[];
}

const PLAYERS = ['Alice', 'Bob', 'Charlie', 'Dave'];
const TEAMS = ['Team 1', 'Team 2'];
/** No sane game gets near this; hitting it means the bots have stopped bidding. */
const MAX_HANDS = 200;

/** Continue `manager` (a fresh game by default) until someone wins. */
export function playGame(
  bots: Bot[], rng: Rng, manager: GameManager = new GameManager([...PLAYERS], [...TEAMS]),
): GameRecord {
  const hands: HandRecord[] = [];
  while (!manager.isGameComplete()) {
    if (hands.length >= MAX_HANDS) throw new Error(`Game not finished after ${MAX_HANDS} hands`);
    const rec = playHand(bots, manager.getDealer(), hands.length, manager.getScores(), rng);
    enterHand(manager, rec.code);
    hands.push(rec);
  }
  return { manager, hands };
}

/** Play a best-of-three through the app's own series code. */
export function playSeries(bots: Bot[], rng: Rng): { manager: GameManager; games: GameRecord[] } {
  const games = [playGame(bots, rng)];
  const manager = games[0].manager;
  manager.convertToSeries();
  while (!manager.isSeriesComplete()) {
    manager.startNextGame();
    games.push(playGame(bots, rng, manager));
    manager.completeGame();
  }
  return { manager, games };
}

/** Net points (bidders minus defenders) for a hand record; 0 for a throw-in. */
export function netForBidder(rec: HandRecord): number {
  if (rec.bidder === 0) return 0;
  const s = calculateScore(rec.code);
  const t = teamOf(rec.bidder);
  return s[t] - s[1 - t];
}
