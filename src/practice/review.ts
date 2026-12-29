// The review of a finished hand: which decisions cost something, judged only on what that player could see.
//
// Each choice is compared with the hint's. Where they differ, both are played out over the same deals of the
// hidden cards, by bots, and the cost is the difference in the chance of winning the GAME, so a 4 that
// loses at 40-41 counts for what it costs. Works for any seat; the screen only asks about the person's.

import { calculateScore } from '../lib/gameState';
import { rngFromHands } from '../lib/awardRng';
import { decide, type Bot } from '../sim/bots';
import { SUIT_OF, shuffle, type Card, type Rng } from '../sim/cards';
import {
  act, defendersOf, handCode, nextDecision, partnerOf, startHand, teamOf, viewFor,
  type Action, type Decision, type HandState,
} from '../sim/hand';
import { solveDefenderTricks } from '../sim/solver';
import { STEADY, TUNED } from '../sim/strategy';
import { hint } from './hints';
import { replay, type HandLog } from './history';

/** same: the hint's choice too. fine: as good, near enough. slip: a small cost. mistake: a clear one. note: not measured. */
export type Verdict = 'same' | 'fine' | 'slip' | 'mistake' | 'note';

export interface Judged {
  /** The number of actions before this one. */
  at: number;
  seat: number;
  mine: Action;
  best: Action;
  verdict: Verdict;
  /** Chance of winning the game after each choice; null when not measured. */
  chance: { mine: number; best: number } | null;
  /** Points given up on average, theirs gained included; null when not measured. */
  points: number | null;
  /** How often the bid would be made, when both choices are bids of our own. */
  made: { mine: number; best: number } | null;
  /** The hint's words for its own choice. */
  why: string;
  /** They did what a hint told them to. */
  followedHint: boolean;
}

/** Costs below these are lost in the noise and in the bots' own judgment. A slip is either one: a trick thrown away
 * counts even when the game is all but decided. From MISTAKE up it's worth interrupting for. */
const SLIP = 0.02;
const SLIP_POINTS = 0.5;
export const MISTAKE = 0.06;
const WORLDS = 240;
const TRIES = 2400;

/** Everyone's stand-in for playing a hand out. */
const PLAYER: Bot = { strategy: TUNED, personality: { ...STEADY, noise: 0.1 } };
const SURE: Bot = { strategy: TUNED, personality: STEADY };

const same = (a: Action, b: Action): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * How far along the way to winning each score is, in log-odds: the chance is the logistic of the difference.
 * Fitted to 120,000 simulated games (2.3 million hands); within a point or so of the simulated rate.
 */
const STRENGTH = [
  1.09, 1.15, 1.22, 1.29, 1.36, 1.44, 1.52, 1.6, 1.69, 1.75, 1.85, 1.95, 2.07, 2.17, 2.26, 2.42, 2.56, 2.7, 2.81, 2.95, 3.21, 3.51,
];
const strength = (score: number): number =>
  (score >= 20 ? STRENGTH[Math.min(score, 41) - 20] : score >= 0 ? score * 0.0545 : Math.max(score, -30) * 0.0395);

export function winChance(us: number, them: number): number {
  if ((us >= 42 || them >= 42) && us !== them) return us > them ? 1 : 0;
  if (us >= 37 && them >= 37) return 0.5; // any bid made wins it
  return 1 / (1 + Math.exp(strength(them) - strength(us)));
}

const known = (d: Decision): boolean => d.kind !== 'pass' && d.kind !== 'discard' && d.kind !== 'card';

/**
 * Deals that fit everything `seat` knows after `steps` actions, as hands in progress. Cards are placed at
 * random within what has been shown; then the deals in which the others would most nearly have bid,
 * called and talked as they did are kept.
 */
function* possibleDeals(log: HandLog, steps: number, seat: number, rng: Rng): Generator<void, HandState[]> {
  const now = replay(log, steps);
  const view = viewFor(now, seat);
  const { bidder, trump } = now;
  const swapped = now.exchanged && bidder > 0;
  const played: Card[][] = [[], [], [], []];
  const voids = [0, 1, 2, 3].map(() => [false, false, false, false]);
  for (const cards of [...now.tricks.map(t => t.cards), now.trick]) {
    const led = cards.length ? SUIT_OF[trump!][cards[0].card] : 0;
    for (const p of cards) {
      played[p.seat - 1].push(p.card);
      if (SUIT_OF[trump!][p.card] !== led) voids[p.seat - 1][led] = true;
    }
  }
  // Hands as they are now (what's played included), then the swap undone.
  const fixed = played.map((cards, i) => (i === seat - 1 ? [...cards, ...now.hands[i]] : cards.slice()));
  const gave = view.discarded; // known to both sides of the swap
  const got = view.passed;
  if (swapped) {
    if (gave !== null && seat === bidder) fixed[partnerOf(bidder) - 1].push(gave);
    if (got !== null && seat === partnerOf(bidder) && !fixed[bidder - 1].includes(got)) fixed[bidder - 1].push(got);
  }
  const taken = new Set(fixed.flat());
  const hidden = Array.from({ length: 24 }, (_, c) => c).filter(c => !taken.has(c));
  const seats = [1, 2, 3, 4].filter(x => x !== seat);
  const pickOne = (cards: Card[]): Card => cards[Math.floor(rng() * cards.length)];

  const deals: Array<{ odd: number; state: HandState }> = [];
  for (let n = 0; n < TRIES; n++) {
    if (n % 25 === 24) yield;
    shuffle(hidden, rng);
    const hands = fixed.map(h => h.slice());
    const stuck = hidden.some(c => {
      const at = seats.find(x => hands[x - 1].length < 6 && !(trump !== null && voids[x - 1][SUIT_OF[trump][c]]));
      if (at !== undefined) hands[at - 1].push(c);
      return at === undefined;
    });
    if (stuck) continue;
    let passed = now.passed;
    let discarded = now.discarded;
    if (swapped) {
      const b = hands[bidder - 1];
      const p = hands[partnerOf(bidder) - 1];
      passed = got ?? pickOne(b);
      discarded = gave ?? pickOne(p);
      hands[bidder - 1] = [...b.filter(c => c !== passed), discarded];
      hands[partnerOf(bidder) - 1] = [...p.filter(c => c !== discarded), passed];
    } else if (now.passed !== null && seat !== partnerOf(bidder)) {
      passed = pickOne(hands[partnerOf(bidder) - 1]);
    }
    // Play it forward, counting what the others would have done differently.
    const state = startHand(log.dealer, log.pepper, hands, log.speakers);
    let odd = 0;
    for (const action of log.actions.slice(0, steps)) {
      const d = nextDecision(state)!;
      const did: Action = action.kind === 'pass' ? { kind: 'pass', card: passed! }
        : action.kind === 'discard' ? { kind: 'discard', card: discarded! } : action;
      if (d.seat !== seat && d.kind !== 'card') {
        const would = decide(d, viewFor(state, d.seat), SURE, log.scores, rng, {});
        if (!same(would, did)) odd += known(d) ? 1 : 0.5;
      }
      act(state, did);
    }
    deals.push({ odd, state });
    if (odd === 0 && deals.length > WORLDS && deals.filter(x => x.odd === 0).length >= WORLDS) break;
  }
  return deals.sort((a, b) => a.odd - b.odd).slice(0, WORLDS).map(x => x.state);
}

interface Result { win: number; net: number; bid: boolean; made: boolean }

/** Take the action in this deal and let bots finish the hand. */
function finish(from: HandState, action: Action, seat: number, scores: HandLog['scores'], rng: Rng): Result {
  const h: HandState = {
    ...from, hands: from.hands.map(x => x.slice()), bids: from.bids.slice(), talk: from.talk.slice(), tricks: from.tricks.slice(), trick: from.trick.slice(),
  };
  act(h, action);
  const plans = {};
  for (let d = nextDecision(h); d; d = nextDecision(h)) act(h, decide(d, viewFor(h, d.seat), PLAYER, scores, rng, plans));
  const code = handCode(h);
  const points = h.bidder ? calculateScore(code) : [0, 0];
  const us = teamOf(seat);
  return {
    win: winChance(scores[us] + points[us], scores[1 - us] + points[1 - us]), net: points[us] - points[1 - us],
    bid: h.bidder === seat, made: h.bidder > 0 && points[teamOf(h.bidder)] > 0,
  };
}

/** The same, if everyone then played perfectly with the cards face up. */
function perfect(from: HandState, card: Card, seat: number, scores: HandLog['scores']): Pick<Result, 'win' | 'net'> {
  const order = [from.bidder, ...defendersOf(from.bidder)];
  const me = order.indexOf(seat);
  const hands = order.map(x => from.hands[x - 1].filter(c => c !== card));
  const trick = [...from.trick.map(p => ({ player: order.indexOf(p.seat), card: p.card })), { player: me, card }];
  const theirs = from.tricks.filter(t => t.winner !== from.bidder).length + solveDefenderTricks(hands, from.trump!, (me + 1) % 3, trick);
  const bid = from.pepper ? 'P' : ['4', '5', '6', 'M', 'D'][from.level];
  const points = calculateScore(`${from.dealer}${from.bidder}${bid}${'CDSHN'[from.trump!]}P${theirs}`);
  const us = teamOf(seat);
  return { win: winChance(scores[us] + points[us], scores[1 - us] + points[1 - us]), net: points[us] - points[1 - us] };
}

const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

/** The decisions worth looking at: a real choice, by this seat. */
export function choices(log: HandLog, seat: number): number[] {
  const h = replay(log, 0);
  return log.actions.flatMap((action, at) => {
    const d = nextDecision(h)!;
    const real = d.seat === seat && !(d.kind === 'bid' && d.levels.length === 0) && !(d.kind === 'card' && d.cards.length === 1);
    act(h, action);
    return real ? [at] : [];
  });
}

/** The average gap, or 0 if it could be chance. */
function gapBetween(best: number[], mine: number[]): number {
  const gap = best.map((x, i) => x - mine[i]);
  const middle = mean(gap);
  const error = Math.sqrt(mean(gap.map(g => (g - middle) ** 2)) / Math.max(1, gap.length));
  return middle > 2 * error ? middle : 0;
}

/** Judge one decision, pausing often (it can take a second on a slow phone when the choice wasn't the hint's). */
export function* judging(log: HandLog, at: number): Generator<void, Judged> {
  const before = replay(log, at);
  const d = nextDecision(before)!;
  const { seat } = d;
  const mine = log.actions[at];
  const view = viewFor(before, seat);
  // Seeded by what they could see, so the same position always gets the same verdict, whatever was hidden.
  const rng = rngFromHands([JSON.stringify(view), log.scores.join()]);
  const h = hint(d, view, log.scores, rng);
  const shown = log.hints.find(x => x.at === at);
  const base = {
    at, seat, mine, best: h.action, why: h.text, chance: null, points: null, made: null,
    followedHint: seat === log.speakers[0] && shown !== undefined && same(shown.action, mine),
  };
  if (same(mine, h.action)) return { ...base, verdict: 'same' };
  // What you say about your stops only matters through what your team then does.
  if (mine.kind === 'talk') return { ...base, verdict: 'note' };

  const deals = yield* possibleDeals(log, at, seat, rng);
  if (deals.length === 0) return { ...base, verdict: 'fine' };
  const a: Result[] = [];
  const b: Result[] = [];
  const perfectA: Array<Pick<Result, 'win' | 'net'>> = [];
  const perfectB: typeof perfectA = [];
  const bids = { mine: [] as number[], best: [] as number[] };
  for (const deal of deals) {
    if (a.length % 5 === 4) yield;
    const x = finish(deal, mine, seat, log.scores, rng);
    const y = finish(deal, h.action, seat, log.scores, rng);
    a.push(x);
    b.push(y);
    if (x.bid) bids.mine.push(+x.made);
    if (y.bid) bids.best.push(+y.made);
    if (mine.kind === 'card' && h.action.kind === 'card') {
      perfectA.push(perfect(deal, mine.card, seat, log.scores));
      perfectB.push(perfect(deal, h.action.card, seat, log.scores));
    }
  }
  const cost = (of: 'win' | 'net'): number => {
    const get = (r: Pick<Result, 'win' | 'net'>) => r[of];
    const played = gapBetween(b.map(get), a.map(get));
    // Bots finishing the hand and perfect play each have blind spots, so a card is only wrong if both say so.
    return perfectA.length ? Math.max(0, Math.min(played, mean(perfectB.map(get)) - mean(perfectA.map(get)))) : played;
  };
  const chance = { mine: mean(a.map(r => r.win)), best: mean(b.map(r => r.win)) };
  const points = cost('net');
  const verdict: Verdict = cost('win') >= MISTAKE ? 'mistake'
    : cost('win') >= SLIP || (points >= SLIP_POINTS && chance.best >= chance.mine) ? 'slip' : 'fine';
  const both = mine.kind === 'bid' && h.action.kind === 'bid' && mine.level !== null && h.action.level !== null
    && bids.mine.length >= 30 && bids.best.length >= 30;
  return { ...base, chance, points, verdict, made: both ? { mine: mean(bids.mine), best: mean(bids.best) } : null };
}

/** All at once. */
export function judge(log: HandLog, at: number): Judged {
  const work = judging(log, at);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

/** Tricks the defenders would have taken from the first lead if everyone had seen every card. Null if it wasn't played. */
export function withEveryCardShowing(log: HandLog): number | null {
  const first = log.actions.findIndex(a => a.kind === 'card');
  if (first < 0) return null;
  const h = replay(log, first);
  return solveDefenderTricks([h.bidder, ...defendersOf(h.bidder)].map(x => h.hands[x - 1]), h.trump!, 0);
}
