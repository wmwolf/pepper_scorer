// One hand of Pepper as a step-by-step state machine: who must decide what, and what happens next.
//
// Nothing here chooses anything. `nextDecision` says whose turn it is and what they may do; `act`
// checks an action against the rules and applies it. Bots (bots.ts) and a person at a screen answer
// the same questions, so the simulator and a playable game share one set of rules.
//
// HandState is plain JSON, so a game can be saved in the middle of a hand. It holds everyone's
// cards: anything shown to a player must come from `viewFor`, which leaves out what they can't see.

import { HAND_SIZE, SUIT_OF, TRUMPS, legalPlays, trickValue, type Card } from './cards';
import { LEVELS } from './strategy';
import type { Talk } from './talk';

const CLUBS = 0;
const FOUR = 0;
const FIVE = 1;
const DOUBLE_MOON = 4;

export interface PlayedCard { seat: number; card: Card }

export interface HandState {
  dealer: number;
  /** Pepper round: the player left of the dealer must take a 4. */
  pepper: boolean;
  /** Current cards by seat - 1. */
  hands: Card[][];
  /** Bids so far in order; level null = pass. Empty in a pepper round. */
  bids: Array<{ seat: number; level: number | null }>;
  /** Current high bidder (0 = none yet) and level (-1 = none yet). */
  bidder: number;
  level: number;
  trump: number | null;
  /** The two cards of the exchange, face down until both are chosen. */
  passed: Card | null;
  discarded: Card | null;
  exchanged: boolean;
  talk: Array<{ seat: number; talk: Talk }>;
  /** Free tricks asked for (0 = did not ask), and whether the bidder granted them. */
  asked: number;
  granted: boolean | null;
  /** The bidder has already refused two; `asked` is now the follow-up request for one. */
  refusedTwo?: boolean;
  /** null until the defenders settle it. */
  play: boolean | null;
  /** Seats that settle stay / ask / fold when their team defends; otherwise the bidder's left does. */
  speakers: number[];
  tricks: Array<{ cards: PlayedCard[]; winner: number }>;
  trick: PlayedCard[];
}

export type Action =
  | { kind: 'bid'; level: number | null }
  | { kind: 'trump'; trump: number }
  | { kind: 'pass'; card: Card }
  | { kind: 'discard'; card: Card }
  | { kind: 'talk'; talk: Talk }
  | { kind: 'defend'; choice: 'play' | 'fold' | 'ask'; tricks?: number }
  | { kind: 'grant'; yes: boolean }
  | { kind: 'refused'; choice: 'play' | 'fold' | 'ask' }
  | { kind: 'card'; card: Card };

export type Decision =
  /** Levels that beat the table; passing is always allowed. */
  | { kind: 'bid'; seat: number; levels: number[] }
  | { kind: 'trump'; seat: number }
  /** Partner's gift to the bidder / the card the bidder gives up. Neither sees the other's first. */
  | { kind: 'pass' | 'discard'; seat: number; cards: Card[] }
  | { kind: 'talk'; seat: number }
  /** How many free tricks may be asked for: up to 2 on a 4, 1 on a 5, none above. */
  | { kind: 'defend'; seat: number; maxAsk: number }
  | { kind: 'grant'; seat: number; tricks: number }
  /** Turned down. After asking for two they may still ask for one. */
  | { kind: 'refused'; seat: number; maxAsk: number }
  | { kind: 'card'; seat: number; cards: Card[] };

export const teamOf = (seat: number): number => (seat - 1) % 2;
export const seatAfter = (seat: number, n: number): number => ((seat - 1 + n) % 4) + 1;
export const partnerOf = (seat: number): number => seatAfter(seat, 2);
/** The two defenders, starting from the bidder's left. */
export const defendersOf = (bidder: number): [number, number] => [seatAfter(bidder, 1), seatAfter(bidder, 3)];

export function startHand(dealer: number, pepper: boolean, hands: Card[][], speakers: number[] = []): HandState {
  return {
    dealer, pepper, hands: hands.map(h => h.slice()),
    bids: [], bidder: pepper ? seatAfter(dealer, 1) : 0, level: pepper ? FOUR : -1, trump: null,
    passed: null, discarded: null, exchanged: false, talk: [], asked: 0, granted: null, play: null,
    speakers, tricks: [], trick: [],
  };
}

const speakerFor = (s: HandState): number => {
  const [left, right] = defendersOf(s.bidder);
  return !s.speakers.includes(left) && s.speakers.includes(right) ? right : left;
};

/** Tricks (or granted free tricks) for the defenders: the last character of the app's hand code. */
export const defenderTricks = (s: HandState): number => (s.play
  ? s.tricks.filter(t => t.winner !== s.bidder).length
  : s.granted ? s.asked : 0);

/** Whose turn it is and what they may do; null once the hand is over. */
export function nextDecision(s: HandState): Decision | null {
  if (!s.pepper && s.bids.length < 4) {
    return {
      kind: 'bid', seat: seatAfter(s.dealer, s.bids.length + 1),
      levels: LEVELS.map((_, l) => l).filter(l => l > s.level),
    };
  }
  if (s.bidder === 0) return null; // everyone passed
  if (s.trump === null) return { kind: 'trump', seat: s.bidder };
  if (s.level !== DOUBLE_MOON && !s.exchanged) {
    const kind = s.passed === null ? 'pass' : 'discard';
    const seat = kind === 'pass' ? partnerOf(s.bidder) : s.bidder;
    return { kind, seat, cards: s.hands[seat - 1] };
  }
  if (s.play === null) {
    if (s.talk.length < 2) return { kind: 'talk', seat: defendersOf(s.bidder)[s.talk.length] };
    if (s.asked === 0) {
      return { kind: 'defend', seat: speakerFor(s), maxAsk: s.level === FOUR ? 2 : s.level === FIVE ? 1 : 0 };
    }
    if (s.granted === null) return { kind: 'grant', seat: s.bidder, tricks: s.asked };
    return { kind: 'refused', seat: speakerFor(s), maxAsk: s.asked === 2 ? 1 : 0 };
  }
  if (!s.play || s.tricks.length === HAND_SIZE) return null;
  const order = [s.bidder, ...defendersOf(s.bidder)];
  const leader = s.tricks.length === 0 ? s.bidder : s.tricks[s.tricks.length - 1].winner;
  const seat = order[(order.indexOf(leader) + s.trick.length) % 3];
  const led = s.trick.length === 0 ? null : SUIT_OF[s.trump][s.trick[0].card];
  return { kind: 'card', seat, cards: legalPlays(s.hands[seat - 1], led, s.trump) };
}

const without = (hand: Card[], card: Card): Card[] => hand.filter(c => c !== card);

/** Apply the current decision-maker's action, in place. Throws if the rules don't allow it. */
export function act(s: HandState, action: Action): void {
  const d = nextDecision(s);
  if (!d) throw new Error('The hand is over');
  if (d.kind !== action.kind) throw new Error(`Expected ${d.kind} from seat ${d.seat}, got ${action.kind}`);
  const refuse = (why: string): never => { throw new Error(`Illegal ${action.kind} by seat ${d.seat}: ${why}`); };

  switch (action.kind) {
    case 'bid':
      if (action.level !== null) {
        if (d.kind !== 'bid' || !d.levels.includes(action.level)) refuse('does not beat the table');
        s.level = action.level;
        s.bidder = d.seat;
      }
      s.bids.push({ seat: d.seat, level: action.level });
      break;
    case 'trump':
      if (TRUMPS[action.trump] === undefined) refuse('no such trump');
      s.trump = action.trump;
      settleIfForced(s);
      break;
    case 'pass':
    case 'discard':
    case 'card':
      if (!('cards' in d) || !d.cards.includes(action.card)) refuse('that card may not be used');
      if (action.kind === 'pass') s.passed = action.card;
      else if (action.kind === 'discard') exchange(s, action.card);
      else playCard(s, d.seat, action.card);
      break;
    case 'talk':
      s.talk.push({ seat: d.seat, talk: action.talk });
      break;
    case 'defend':
      if (action.choice === 'ask') {
        const n = action.tricks ?? 0;
        if (d.kind !== 'defend' || !Number.isInteger(n) || n < 1 || n > d.maxAsk) refuse('cannot ask for that many');
        s.asked = n;
      } else s.play = action.choice === 'play';
      break;
    case 'grant':
      s.granted = action.yes;
      if (action.yes) s.play = false;
      break;
    case 'refused':
      if (action.choice === 'ask') {
        if (d.kind !== 'refused' || d.maxAsk < 1) refuse('nothing left to ask for');
        s.asked = 1;
        s.granted = null;
        s.refusedTwo = true;
        break;
      }
      s.play = action.choice === 'play';
      break;
  }
}

/** Clubs must be played: there is nothing to talk about or negotiate. */
function settleIfForced(s: HandState): void {
  if (s.trump === CLUBS) s.play = true;
}

function exchange(s: HandState, discard: Card): void {
  const partner = partnerOf(s.bidder) - 1;
  const bidder = s.bidder - 1;
  s.hands[bidder] = [...without(s.hands[bidder], discard), s.passed!];
  s.hands[partner] = [...without(s.hands[partner], s.passed!), discard];
  s.discarded = discard;
  s.exchanged = true;
}

function playCard(s: HandState, seat: number, card: Card): void {
  s.hands[seat - 1] = without(s.hands[seat - 1], card);
  s.trick.push({ seat, card });
  if (s.trick.length < 3) return;
  const trump = s.trump!;
  const led = SUIT_OF[trump][s.trick[0].card];
  let best = s.trick[0];
  for (const p of s.trick) if (trickValue(p.card, led, trump) > trickValue(best.card, led, trump)) best = p;
  s.tricks.push({ cards: s.trick, winner: best.seat });
  s.trick = [];
}

/** The app's encoding of a finished hand, ready for GameManager ("30" for a throw-in). */
export function handCode(s: HandState): string {
  if (nextDecision(s)) throw new Error('The hand is not finished');
  if (s.bidder === 0) return `${s.dealer}0`;
  const bid = s.pepper ? 'P' : LEVELS[s.level];
  return `${s.dealer}${s.bidder}${bid}${TRUMPS[s.trump!]}${s.play ? 'P' : 'F'}${defenderTricks(s)}`;
}

/** What one seat can see: their own cards, and everything said or played in the open. */
export type SeatView = Omit<HandState, 'hands' | 'passed' | 'discarded'> & {
  seat: number;
  hand: Card[];
  /** The exchange, for the two people in it once it is done. Your own choice shows right away. */
  passed: Card | null;
  discarded: Card | null;
};

export function viewFor(s: HandState, seat: number): SeatView {
  const isBidder = seat === s.bidder;
  const isPartner = s.bidder > 0 && seat === partnerOf(s.bidder);
  // Field by field rather than spread: faster (this runs on every decision), and a new HandState field
  // stays hidden until someone decides it is public.
  return {
    seat, hand: s.hands[seat - 1],
    passed: isPartner || (isBidder && s.exchanged) ? s.passed : null,
    discarded: isBidder || (isPartner && s.exchanged) ? s.discarded : null,
    dealer: s.dealer, pepper: s.pepper, bids: s.bids, bidder: s.bidder, level: s.level, trump: s.trump,
    exchanged: s.exchanged, talk: s.talk, asked: s.asked, granted: s.granted, refusedTwo: s.refusedTwo, play: s.play,
    speakers: s.speakers, tricks: s.tricks, trick: s.trick,
  };
}
