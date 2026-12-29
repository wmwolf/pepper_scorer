// A practice game: one person and three bots. No DOM and no timers here; app.ts drives it.
//
// The rules live in sim/hand.ts, the bots in sim/bots.ts, and scoring in the app's own GameManager.
// This ties them together and saves the lot, mid-hand included. Never import Firebase here.

import { GameManager, calculateScore, isHandComplete, isPepperRound } from '../lib/gameState';
import { deal, type Card, type Rng } from '../sim/cards';
import { decide, type Plans } from '../sim/bots';
import { enterHand } from '../sim/engine';
import {
  act, handCode, nextDecision, partnerOf, startHand, teamOf, viewFor,
  type Action, type Decision, type HandState, type SeatView,
} from '../sim/hand';
import { newLog, replay, type HandLog } from './history';
import {
  DEFAULT_CHOICES, STYLES, drawPlayer, isPlayer, makeBot, moodFor, type Choices, type Player, type StyleName,
} from './table';

const VERSION = 3;
/** Kept apart from the scorer's `currentGame`, so practising never disturbs a real game. */
export const SAVE_KEY = 'practiceGame';

const BOT_NAMES = ['Mabel', 'Otis', 'Pearl', 'Gus', 'Hazel', 'Walt', 'Dottie', 'Floyd', 'Irma', 'Chester'];

export interface Session {
  version: number;
  /** The person's seat, 1-4. Random, so they don't always deal first. */
  me: number;
  game: GameManager;
  hand: HandState;
  /** Who the bots are, by seat - 1; null for me. */
  bots: Array<Player | null>;
  /** The style each seat is playing this hand (a wildcard's changes). */
  moods: StyleName[];
  /** Trump each bot had in mind when it bid. */
  plans: Plans;
  /** This hand from the deal on. Null only in a game saved before there were logs, until the next deal. */
  log: HandLog | null;
  /** The hand before this one. */
  before: HandLog | null;
  /** Tricks each seat has won in the finished hands. Null in a game that began before these were counted. */
  tricks: number[] | null;
}

/** `choices`: my partner, then the opponents on my left and right. */
export function newSession(rng: Rng = Math.random, choices: Choices = DEFAULT_CHOICES): Session {
  const names = [...BOT_NAMES];
  const me = 1 + Math.floor(rng() * 4);
  const players = [1, 2, 3, 4].map(seat => (
    seat === me ? 'You' : names.splice(Math.floor(rng() * names.length), 1)[0]));
  const team = (a: number, b: number) => (b === me ? `You & ${players[a - 1]}` : `${players[a - 1]} & ${players[b - 1]}`);
  const game = new GameManager(players, [team(1, 3), team(2, 4)]);
  const [partner, left, right] = choices.map(c => drawPlayer(c, rng));
  const bots = [1, 2, 3, 4].map(seat => [null, left, partner, right][(seat - me + 4) % 4]);
  const hand = dealHand(game, me, rng);
  return {
    version: VERSION, me, game, bots, moods: moodsFor(bots, rng), hand, plans: {},
    log: newLog(hand, game.getScores()), before: null, tricks: [0, 0, 0, 0],
  };
}

const moodsFor = (bots: Session['bots'], rng: Rng): StyleName[] =>
  bots.map(b => (b ? moodFor(b, rng) : 'balanced'));

const handsPlayed = (game: GameManager): number => game.state.hands.filter(isHandComplete).length;

/** The person speaks for their team when it defends. */
const dealHand = (game: GameManager, me: number, rng: Rng): HandState =>
  startHand(game.getDealer(), isPepperRound(handsPlayed(game)), deal(rng), [me]);

export function dealNext(s: Session, rng: Rng = Math.random): void {
  if (nextDecision(s.hand)) throw new Error('This hand is not finished');
  if (s.game.isGameComplete()) throw new Error('The game is over');
  s.hand = dealHand(s.game, s.me, rng);
  s.moods = moodsFor(s.bots, rng);
  s.plans = {};
  s.before = s.log;
  s.log = newLog(s.hand, s.game.getScores());
}

/** 1-based number of the hand on the table, whether or not it has been scored. */
export const handNumber = (s: Session): number => handsPlayed(s.game) + (nextDecision(s.hand) ? 1 : 0);

const botAt = (s: Session, seat: number, rng: Rng) => makeBot(s.bots[seat - 1]!, s.moods[seat - 1], rng);

/** Apply anyone's action; a finished hand goes straight onto the score. */
export function submit(s: Session, action: Action): void {
  act(s.hand, action);
  s.log?.actions.push(action);
  if (nextDecision(s.hand)) return;
  enterHand(s.game, handCode(s.hand));
  for (const t of s.tricks ? s.hand.tricks : []) s.tricks![t.winner - 1]++;
}

/** Let the bot whose turn it is move. */
export function botMove(s: Session, rng: Rng = Math.random): void {
  const d = nextDecision(s.hand);
  if (!d || d.seat === s.me) throw new Error('It is not a bot\'s turn');
  submit(s, decide(d, viewFor(s.hand, d.seat), botAt(s, d.seat, rng), s.game.getScores(), rng, s.plans));
}

export const myDecision = (s: Session): Decision | null => {
  const d = nextDecision(s.hand);
  return d && d.seat === s.me ? d : null;
};

/**
 * Do my cards stay face down for now? Until it's my turn to bid (or trump is called, in a pepper round),
 * so that I watch the bidding rather than my hand.
 */
export function cardsDown(s: Session): boolean {
  const h = s.hand;
  const d = nextDecision(h);
  if (!d || h.trump !== null) return false;
  if (h.pepper) return h.bidder !== s.me;
  return d.kind === 'bid' && d.seat !== s.me && !h.bids.some(b => b.seat === s.me);
}

/** The move to make for me when I have no choice: passing over a double moon, or my last card. */
export function onlyMove(s: Session): Action | null {
  const d = myDecision(s);
  if (d?.kind === 'bid' && d.levels.length === 0) return { kind: 'bid', level: null };
  if (d?.kind === 'card' && s.hand.hands[s.me - 1].length === 1) return { kind: 'card', card: d.cards[0] };
  return null;
}

export const myView = (s: Session): SeatView => viewFor(s.hand, s.me);

/** What a defending partner thinks the team should do, having heard your stops. */
export function partnerAdvice(s: Session): Action | null {
  const d = myDecision(s);
  if (!d || (d.kind !== 'defend' && d.kind !== 'refused')) return null;
  const seat = partnerOf(s.me);
  return decide(d, viewFor(s.hand, seat), botAt(s, seat, () => 0.5), s.game.getScores(), () => 0.5, {});
}

/**
 * Am I out of this hand because my partner is playing it alone? Not until the tricks start: clubs are
 * settled as "play" before the exchange, while I still have a card to choose.
 */
export const sittingOut = (s: Session): boolean => {
  const d = nextDecision(s.hand);
  return s.hand.play === true && s.hand.bidder === partnerOf(s.me) && (d === null || d.kind === 'card');
};

/** Partner's cards, but only once you are sitting out and can't use the information. */
export const partnerCards = (s: Session): Card[] | null =>
  (sittingOut(s) ? s.hand.hands[s.hand.bidder - 1] : null);

export interface Outcome {
  /** 0 for a throw-in. */
  bidder: number;
  made: boolean;
  /** Tricks (or free tricks) for the defenders. */
  defenders: number;
  /** Points for my team and theirs. */
  us: number;
  them: number;
}

export function outcome(s: Session): Outcome {
  const code = handCode(s.hand);
  const points = code.length > 2 ? calculateScore(code) : [0, 0];
  const mine = teamOf(s.me);
  return {
    bidder: s.hand.bidder,
    made: s.hand.bidder > 0 && points[teamOf(s.hand.bidder)] > 0,
    defenders: Number(code[5] ?? 0),
    us: points[mine], them: points[1 - mine],
  };
}

export const save = (s: Session): string => JSON.stringify({ ...s, game: s.game.state });

/** Null for anything that isn't a game this version can continue. */
export function restore(json: string | null): Session | null {
  if (!json) return null;
  try {
    const raw = JSON.parse(json);
    // Version 2 was the same without the logs.
    if (raw?.version === 2) Object.assign(raw, { version: VERSION, log: null, before: null });
    if (!Array.isArray(raw?.tricks) || raw.tricks.length !== 4 || !raw.tricks.every(Number.isInteger)) Object.assign(raw ?? {}, { tricks: null });
    if (raw?.version !== VERSION || ![1, 2, 3, 4].includes(raw.me)) return null;
    const s: Session = { ...raw, game: GameManager.fromJSON(JSON.stringify(raw.game)) };
    nextDecision(s.hand);
    if (!s.bots.every((b, i) => (i === s.me - 1 ? b === null : isPlayer(b))) || s.bots.length !== 4) return null;
    if (s.moods.length !== 4 || !s.moods.every(m => Object.hasOwn(STYLES, m) && m !== 'wildcard')) return null;
    for (const log of [s.log, s.before]) if (log) replay(log);
    if (s.hand.hands.length !== 4 || s.game.state.players.length !== 4) return null;
    return s;
  } catch {
    return null;
  }
}
