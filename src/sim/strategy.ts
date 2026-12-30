// Table decisions: what to bid, which trump to call, and the stay / ask / fold negotiation.
//
// A Strategy is a flat bag of thresholds on two quantities: `handTricks` for the bidder
// (evaluate.ts) and the stops the defenders announce, added up (`hear` in talk.ts). Every number was tuned by self-play tournaments
// (docs/bot-strategy.md records the rounds). A Personality nudges those thresholds and blurs the
// player's judgement, so a table of bots plays like people rather than like four copies of one bot.

import { ACE, NO_TRUMP, POWER, RIGHT, TRUMPS, bySuit, type Card, type Rng } from './cards';
import type { BidValue } from '../lib/auction';
import { handTricks, hasBower } from './evaluate';

export const LEVELS: readonly BidValue[] = ['4', '5', '6', 'M', 'D'];
export const BID_POINTS = [4, 5, 6, 7, 14];

export interface Strategy {
  /**
   * Minimum value to bid 4 / 5 / 6 / moon / double moon with a trump suit. The first three are judged
   * on the expected value after the exchange; moons on the six cards as they stand, which predicts a
   * clean sweep much better.
   */
  bid: number[];
  /** The same for no trump. */
  bidNoTrump: number[];
  /** Added to the thresholds when overcalling partner / an opponent, by the level on the table (4, 5); moons are not adjusted. */
  overPartner: number[];
  overOpponent: number[];
  /**
   * A no-trump hand good enough for a moon, but standing below this, bids 6 instead: partner's card
   * helps less without trump, and a 6 costs only the 6 when one trick gets away. 0 = never.
   */
  noTrumpSix: number;
  /**
   * The "suicide" bid: expected value at which to outbid opponents whose bid would win them the game,
   * even though it will probably fail. A 5 over their 4; and a 6 over their 5, by their score (37 to
   * 41), because the tricks they take while setting us count too. Infinity = never.
   */
  suicideFive: number;
  /** The same 5 once partner has bid or passed, by their score; the last entry is them at 41 with us at 37 or more. */
  lastFive: number[];
  suicideSix: number[];
  /** Added to a no-trump call's rating when choosing between it and a suit. */
  noTrumpEdge: number;
  /**
   * Tricks taken off a trump suit held without either bower. Doesn't apply when the call is forced
   * (pepper) or the game is nearly lost. Infinity = never call one.
   */
  noBower: number;
  /**
   * Never bid 6 or more in a suit without the right bower, unless the game is nearly lost: it takes every
   * trick, and an opponent holds the right two times in three.
   */
  sixNeedsRight: boolean;
  /**
   * Tricks taken off a call with only two trumps. They're worth what they look like on average, but passing
   * costs less with such a hand, so it should be better before bidding.
   */
  twoTrumps: number;
  /** Combined stops at which defenders simply play, by bid level, against a trump suit / no trump. */
  stay: number[];
  stayNoTrump: number[];
  /** Combined stops at which they ask for 2 / 1 free tricks (4-bid) or 1 (5-bid). */
  askTwo: number;
  askOne: number;
  askOneOnFive: number;
  /** After a refusal: combined stops at which they play anyway, for a 4- and 5-bid. */
  stayRefused: number[];
  /** Bidder grants the ask when their final hand is worth at most this. */
  grantTwo: number;
  grantOne: number;
  grantOneOnFive: number;
  /** Score awareness (see the functions below). */
  /** A moon or double needs this much more with two or more side cards in suits I don't have the ace of. */
  moonLosers: number;
  /** Stops defenders can do without when a single trick wins them the game. */
  oneToWin: number;
  useScore: boolean;
  /** How far to lower bidding thresholds when the opponents are one bid from winning. */
  desperation: number;
  /** Hand value needed to bid at all when a made 4 would still let them win. A bit more once partner has passed. */
  allOrNothing: number;
}

export interface Personality {
  name: string;
  /** Tricks added to one's own view of a hand when bidding (positive = aggressive). */
  bidding: number;
  /** Extra for moon and double moon only. */
  moons: number;
  /** Extra for no trump calls. */
  noTrump: number;
  /** Extra for a 6 over an opponent's 5, just to deny them. */
  spite: number;
  /**
   * Stubbornness (positive) or caution. Half of it is added to the stops when deciding whether to stay,
   * and a quarter to how generously they read a doubtful stop.
   */
  defending: number;
  /** How much stronger a hand they will still grant free tricks with. */
  generosity: number;
  /** Will bid 4 on four trumps and a side ace without a bower: sound on average, but most people won't. */
  gambler: boolean;
  /**
   * How often they stay when refused a free trick on a 4, holding almost enough stops. It costs them points on
   * average, but if they never did it, refusing would be safe on any hand.
   */
  calls: number;
  /** Standard deviation, in tricks, of misjudging a hand. */
  noise: number;
}

export const STEADY: Personality = {
  name: 'steady', bidding: 0, moons: 0, noTrump: 0, spite: 0, defending: 0, generosity: 0, gambler: false, calls: 0, noise: 0,
};

/** Scores from one team's point of view. */
export interface Standing { us: number; them: number }

const wins = (a: number, b: number): boolean => a >= 42 && a > b;

/** Roughly normal noise, sd `sd`. */
export function jitter(sd: number, rng: Rng): number {
  if (sd === 0) return 0;
  return sd * Math.sqrt(3) * ((rng() + rng() + rng() + rng()) - 2);
}

export interface Call { level: number; trump: number }

/** The opponents' next bid could win them the game, so caution buys nothing. */
export const facingDefeat = (score: Standing): boolean => wins(score.them + 5, score.us);

const worthAGamble = (hand: Card[], trump: number): boolean => {
  const suits = bySuit(hand, trump);
  return suits[trump].length >= 4 && suits.some((s, i) => i !== trump && s[0] === ACE);
};

/** Side cards in suits without the ace: each is a trick a moon can lose. */
export const sideLosers = (hand: Card[], trump: number): number =>
  bySuit(hand, trump).reduce((n, cards, suit) => n + (suit !== trump && cards[0] !== ACE ? cards.length : 0), 0);

/** Rate every trump call; returns the best with its adjusted value. `desperate` allows any suit on its merits. */
export function bestTrump(
  hand: Card[], s: Strategy, p: Personality, rng: Rng, desperate = false,
): { trump: number; value: number } {
  let pick = { trump: 1, value: -Infinity, rating: -Infinity };
  for (let t = 0; t < TRUMPS.length; t++) {
    let value = handTricks(hand, t, false) + jitter(p.noise, rng);
    if (t !== NO_TRUMP && !desperate && !hasBower(hand, t) && !(p.gambler && worthAGamble(hand, t))) value -= s.noBower;
    if (t !== NO_TRUMP && !desperate && bySuit(hand, t)[t].length <= 2) value -= s.twoTrumps;
    let rating = value;
    if (t === NO_TRUMP) rating += p.noTrump + s.noTrumpEdge;
    if (rating > pick.rating) pick = { trump: t, value, rating };
  }
  return pick;
}

/**
 * Bid or pass (null). `high` is the level already on the table (-1 = none) and `highIsPartner` says
 * whose it is.
 */
export function chooseBid(
  hand: Card[], high: number, highIsPartner: boolean, score: Standing,
  s: Strategy, p: Personality, rng: Rng, partnerDone = false,
): Call | null {
  const { trump, value } = bestTrump(hand, s, p, rng, s.useScore && facingDefeat(score));
  const overcall = high >= 0 ? (highIsPartner ? s.overPartner : s.overOpponent)[high] ?? 0 : 0;
  let shift = p.bidding;

  let suicide = Infinity;
  if (high === 1 && !highIsPartner) shift += p.spite;

  if (s.useScore) {
    // If the opponents' next made bid wins it for them, letting them have it is as bad as going set.
    const bidWinsForThem = wins(score.them + 4, score.us);
    if (bidWinsForThem && !(high >= 0 && highIsPartner)) shift += s.desperation;
    if (high >= 0 && !highIsPartner && wins(score.them + BID_POINTS[high], score.us)) {
      if (high === 0) suicide = !partnerDone ? s.suicideFive : s.lastFive[score.them === 41 && score.us >= 37 ? 5 : Math.min(Math.max(score.them, 37), 41) - 37];
      if (high === 1) suicide = s.suicideSix[Math.min(Math.max(score.them, 37), 41) - 37];
    }
    // Partner already holds a bid that wins if made: leave it alone.
    if (high >= 0 && highIsPartner && wins(score.us + BID_POINTS[high], score.them)) return null;
  }

  // The game being nearly lost lifts the ban on suits without a bower, but such a hand gets no other favors.
  if (trump !== NO_TRUMP && shift > p.bidding && !hasBower(hand, trump)) shift = p.bidding;
  let moonShift = shift + p.moons;
  // Then a 5 lets one trick win it for them, and a moon (or their fold) puts us one bid from winning.
  const farBehind = s.useScore && score.them >= 40 && score.us < 35 && score.us + BID_POINTS[3] >= 37;
  if (trump !== NO_TRUMP && !farBehind && sideLosers(hand, trump) >= 2) moonShift -= s.moonLosers;

  const thresholds = trump === NO_TRUMP ? s.bidNoTrump : s.bid;
  const standing = handTricks(hand, trump, true) + (value - handTricks(hand, trump, false)); // same misjudgement
  let level = -1;
  for (let l = 0; l < LEVELS.length; l++) {
    if ((l >= 3 ? standing + moonShift : value - overcall + shift) >= thresholds[l]) level = l;
  }
  if (trump === NO_TRUMP && level === 3 && high < 2 && standing + moonShift < s.noTrumpSix) level = 2;
  if (trump !== NO_TRUMP && !(s.useScore && facingDefeat(score))) {
    // Only a gambler gets here without a bower, and the gamble pays at 4 but not at 5.
    if (s.noBower > 0 && !hasBower(hand, trump)) level = Math.min(level, 0);
    if (s.sixNeedsRight && !hand.some(c => POWER[trump][c] === RIGHT)) level = Math.min(level, 1);
  }
  if (level <= high && value + p.bidding >= suicide) level = high + 1;
  if (s.useScore && level > high && level <= 1) {
    // A bid they can beat by losing: the tricks it lets them have would win them the game. A 4 is then never
    // right. Pass, or bid what the hand must really do: five tricks, or all six (so a moon, for what it's worth).
    const givesGame = (l: number) => wins(score.them + 2 - l, score.us + BID_POINTS[l]);
    const bar = high >= 0 ? -Infinity : partnerDone ? s.allOrNothing + 0.4 : s.allOrNothing;
    if (level === 0 && givesGame(0)) level = value + p.bidding >= bar && (trump === NO_TRUMP || hasBower(hand, trump)) ? 1 : -1;
    if (level === 1 && givesGame(1)) level = 3;
  }
  if (level <= high) return null;
  if (s.useScore) {
    // Never bid more than it takes to win the game, whatever tricks they pick up along the way.
    for (let l = high + 1; l < level; l++) {
      if (wins(score.us + BID_POINTS[l], score.them + [2, 1, 0, 0, 0][l])) { level = l; break; }
    }
  }
  return { level, trump };
}

const foldLoses = (level: number, free: number, defenders: Standing): boolean =>
  wins(defenders.them + BID_POINTS[level], defenders.us + free);

/**
 * The defenders' first move. Never called on clubs, which must be played. `lean` is temperament: extra
 * stops (or fewer) when deciding to stay. It doesn't affect asking, which costs nothing.
 */
export function defend(
  level: number, trump: number, combinedStops: number, score: Standing, s: Strategy, lean = 0,
): { choice: 'play' | 'fold' } | { choice: 'ask'; tricks: number } {
  const most = level === 0 ? 2 : level === 1 ? 1 : 0;
  // Folding would hand over the game: play, whatever we hold.
  if (foldLoses(level, 0, score) && foldLoses(level, most, score)) return { choice: 'play' };
  const oneWins = s.useScore && level <= 2 && wins(score.us + 1, score.them + BID_POINTS[level]);
  if (combinedStops + lean + (oneWins ? s.oneToWin : 0) >= (trump === NO_TRUMP ? s.stayNoTrump : s.stay)[level]) return { choice: 'play' };
  let tricks = 0;
  if (level === 0) tricks = combinedStops >= s.askTwo ? 2 : combinedStops >= s.askOne ? 1 : 0;
  if (level === 1) tricks = combinedStops >= s.askOneOnFive ? 1 : 0;
  if (tricks > 0) return { choice: 'ask', tricks };
  return { choice: foldLoses(level, 0, score) ? 'play' : 'fold' };
}

/** Does the bidder give the free tricks? `holds` is their valuation of their final hand. */
export function grants(level: number, asked: number, holds: number, score: Standing, s: Strategy): boolean {
  if (s.useScore) {
    if (wins(score.them + asked, score.us + BID_POINTS[level])) return false; // it would win them the game
    if (wins(score.us + BID_POINTS[level], score.them + asked)) return true;  // it wins us the game
  }
  return holds <= (level === 1 ? s.grantOneOnFive : asked === 2 ? s.grantTwo : s.grantOne);
}

/** Refused two: ask for one? It costs nothing, unless they'd rather play or even that fold loses the game. */
export function asksAgain(level: number, combinedStops: number, score: Standing, s: Strategy): boolean {
  return combinedStops >= s.askOne && !(s.useScore && foldLoses(level, 1, score));
}

/** Refused: play it out, or fold for nothing? */
export function playsAfterRefusal(level: number, combinedStops: number, score: Standing, s: Strategy): boolean {
  return combinedStops >= s.stayRefused[level] || foldLoses(level, 0, score);
}

/** The chance of staying anyway, to keep the bidders honest: less with fewer stops, and half as often on a 5, where it costs more. */
export const callsBluff = (level: number, combinedStops: number, p: Personality): number =>
  p.calls * Math.min(1, combinedStops / 1.25) * (level === 0 ? 1 : 0.5);

/** Round 0: thresholds as an experienced player might guess them. Kept as the yardstick for TUNED. */
export const FIRST_GUESS: Strategy = {
  bid: [4, 5, 5.75, 5.25, 6],
  bidNoTrump: [4, 5, 5.75, 5.25, 6],
  overPartner: [0, 0], overOpponent: [0, 0], noTrumpEdge: 0, noBower: 0, sixNeedsRight: false, twoTrumps: 0,
  noTrumpSix: 0, suicideFive: Infinity, lastFive: [Infinity, Infinity, Infinity, Infinity, Infinity, Infinity], suicideSix: [Infinity, Infinity, Infinity, Infinity, Infinity],
  stay: [2.5, 2, 1.5, 1.5, 1.5],
  stayNoTrump: [2.5, 2, 1.5, 1.5, 1.5],
  askTwo: 2, askOne: 1, askOneOnFive: 1,
  stayRefused: [1.5, 1.5],
  grantTwo: 4, grantOne: 5, grantOneOnFive: 5,
  moonLosers: 0, oneToWin: 0,
  useScore: false, desperation: 0, allOrNothing: 0,
};

/**
 * The result of the tuning rounds in docs/bot-strategy.md, set a little more careful than the numbers alone
 * would have it: that costs about 1 point of win rate, and people hate going set.
 */
export const TUNED: Strategy = {
  bid: [4, 4.85, 6, 5, 5.75],
  bidNoTrump: [4, 4.8, 5.9, 4.7, 5.45],
  overPartner: [-0.1, 0], overOpponent: [-0.2, -0.7], noTrumpEdge: 0.1, noBower: Infinity, sixNeedsRight: true, twoTrumps: 0.4,
  noTrumpSix: 5.5, suicideFive: 4, lastFive: [3.1, 2, 3, 3, 3.9, 3], suicideSix: [3.5, 4, 4.4, 4.7, 4.9],
  stay: [1.5, 1.5, 1.5, 1.5, 1.5],
  stayNoTrump: [1.5, 1.5, 2.5, 2.5, 2.5],
  askTwo: 1, askOne: 0.5, askOneOnFive: 0.5,
  stayRefused: [1.5, 1.5],
  grantTwo: 4, grantOne: 4.25, grantOneOnFive: 4.25,
  moonLosers: 0.5, oneToWin: 1,
  useScore: true, desperation: 0.3, allOrNothing: 4.4,
};
