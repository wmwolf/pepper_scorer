// Plays complete hands, games and series of Pepper with four bot players.
//
// Every hand is really dealt, bid, exchanged, negotiated and (when nobody folds) played trick by
// trick. Results go through the production GameManager one `addHandPart` at a time, so scoring, dealer
// rotation and game end are the app's own code and the output is exactly what the app would store.

import { GameManager, calculateScore, isPepperRound } from '../lib/gameState';
import { HAND_SIZE, TRUMPS, deal, type Card, type Rng } from './cards';
import { heuristicPlayer, playOut, type CardPlayer } from './cardplay';
import { chooseDiscard, choosePass, handTricks } from './evaluate';
import {
  LEVELS, announcedStops, bestTrump, chooseBid, jitter, negotiate,
  type Call, type Personality, type Settlement, type Strategy,
} from './strategy';

export interface Bot {
  strategy: Strategy;
  personality: Personality;
  cards?: CardPlayer;
}

/** Everything that happened on a hand; `code` is the app's encoding. */
export interface HandRecord {
  code: string;
  dealer: number;
  /** Seat 1-4, or 0 for a throw-in. */
  bidder: number;
  level: number;
  trump: number;
  /** Bidder's valuation before and after the exchange, and the defenders' announced stops. */
  dealtValue: number;
  heldValue: number;
  stops: number;
  settlement: Settlement | null;
}

const teamOf = (seat: number): number => (seat - 1) % 2;
const seatAfter = (seat: number, n: number): number => ((seat - 1 + n) % 4) + 1;

export function playHand(
  bots: Bot[], dealer: number, handIndex: number, scores: [number, number], rng: Rng,
  hands: Card[][] = deal(rng),
): HandRecord {
  const pepper = isPepperRound(handIndex);
  let bidder = 0;
  let call: Call | null = null;

  if (pepper) {
    bidder = seatAfter(dealer, 1);
    const bot = bots[bidder - 1];
    call = { level: 0, trump: bestTrump(hands[bidder - 1], bot.strategy, bot.personality, rng).trump };
  } else {
    for (let i = 1; i <= 4; i++) {
      const seat = seatAfter(dealer, i);
      const bot = bots[seat - 1];
      const us = teamOf(seat);
      const bid = chooseBid(
        hands[seat - 1], call ? call.level : -1, bidder > 0 && teamOf(bidder) === us,
        { us: scores[us], them: scores[1 - us] }, bot.strategy, bot.personality, rng,
      );
      if (bid) { call = bid; bidder = seat; }
    }
  }
  if (!call) {
    return {
      code: `${dealer}0`, dealer, bidder: 0, level: -1, trump: -1,
      dealtValue: 0, heldValue: 0, stops: 0, settlement: null,
    };
  }

  const { level, trump } = call;
  const bot = bots[bidder - 1];
  const left = seatAfter(bidder, 1);
  const right = seatAfter(bidder, 3);
  let held = hands[bidder - 1];
  let discard: Card | null = null;
  const dealtValue = handTricks(held, trump, false);
  if (LEVELS[level] !== 'D') {
    discard = chooseDiscard(held, trump);
    const gift = choosePass(hands[seatAfter(bidder, 2) - 1], trump);
    held = held.filter(c => c !== discard).concat(gift);
  }

  const heldValue = handTricks(held, trump, true);
  const combined = [left, right].reduce((sum, s) =>
    sum + announcedStops(hands[s - 1], trump, bots[s - 1].personality, rng), 0);
  const them = teamOf(bidder);
  const settlement = negotiate(
    level, trump, combined, heldValue - bot.personality.generosity + jitter(bot.personality.noise, rng),
    { us: scores[1 - them], them: scores[them] }, bots[left - 1].strategy, bot.strategy,
  );

  let tricks = settlement.free;
  if (settlement.play) {
    tricks = playOut(
      [held, hands[left - 1], hands[right - 1]], trump, discard,
      [bidder, left, right].map(s => bots[s - 1].cards ?? heuristicPlayer) as [CardPlayer, CardPlayer, CardPlayer],
    ).defenderTricks;
  }
  if (tricks < 0 || tricks > HAND_SIZE) throw new Error(`Impossible trick count ${tricks}`);
  const bidChar = pepper ? 'P' : LEVELS[level];
  return {
    code: `${dealer}${bidder}${bidChar}${TRUMPS[trump]}${settlement.play ? 'P' : 'F'}${tricks}`,
    dealer, bidder, level, trump, dealtValue, heldValue, stops: combined, settlement,
  };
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
