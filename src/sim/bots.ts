// Bots answering the questions hand.ts asks. A bot sees only its SeatView, never the other hands.

import { NO_TRUMP, SUIT_OF, type Card, type Rng } from './cards';
import { heuristicPlayer, type CardPlayer, type PlayView } from './cardplay';
import { chooseDiscard, choosePass, handTricks } from './evaluate';
import { defendersOf, partnerOf, teamOf, type Action, type Decision, type SeatView } from './hand';
import {
  asksAgain, bestTrump, callsBluff, chooseBid, defend, facingDefeat, grants, jitter, playsAfterRefusal,
  STEADY, TUNED, type Personality, type Standing, type Strategy,
} from './strategy';
import { announce, combined, hear, ownStops } from './talk';

export interface Bot {
  strategy: Strategy;
  personality: Personality;
  cards?: CardPlayer;
}

/** The trump each seat had in mind when it bid. Losing it is harmless: the bot thinks again. */
export type Plans = Record<number, number>;

const DOUBLE_MOON = 4;
const SURE: Personality = { ...STEADY, noise: 0 };
const never: Rng = () => 0.5;
/** How much each unusual choice counts against a guess. Partners nearly always pass their best trump. */
const ODD = { pass: 0.03, discard: 0.4, call: 0.1, bid: 0.3, talk: 0.4 };

/**
 * Judges guesses at the hidden cards by what people did: the bidder's partner passed their best trump, so any
 * trump they still hold is a lower one; the bidder gave up their least useful card and called their best suit;
 * and defenders said what stops they had. People don't always do the usual thing, so nothing is ruled out.
 */
function oddsFor(v: SeatView): PlayView['odds'] {
  const trump = v.trump!;
  const order = [v.bidder, ...defendersOf(v.bidder)];
  const played: Card[][] = [[], [], []];
  for (const cards of [...v.tricks.map(t => t.cards), v.trick]) for (const p of cards) played[order.indexOf(p.seat)].push(p.card);
  /** Would this hand have called this suit, and bid this much? */
  const known = new Map<number, number>();
  const called = (hand: Card[]): number => {
    const key = hand.reduce((bits, c) => bits | (1 << c), 0);
    const before = known.get(key);
    if (before !== undefined) return before;
    const best = bestTrump(hand, TUNED, SURE, never, v.pepper);
    const enough = (best.trump === NO_TRUMP ? TUNED.bidNoTrump : TUNED.bid)[v.level] - 0.5;
    const odds = (best.trump === trump ? 1 : ODD.call) * (v.pepper || best.value >= enough ? 1 : ODD.bid);
    known.set(key, odds);
    return odds;
  };
  return (hands, out) => {
    let odds = 1;
    const held = [...played[0], ...hands[0]]; // the bidder's six, after the swap
    if (v.seat === v.bidder) {
      if (v.passed !== null && choosePass([...out.filter(c => c !== v.discarded), v.passed], trump) !== v.passed) odds = ODD.pass;
    } else if (v.level === DOUBLE_MOON) odds = called(held);
    else {
      // The likeliest swap that leaves these hands.
      odds = 0;
      const top = choosePass(out, trump);
      const usual = held.filter(c => choosePass([top, c], trump) === c);
      const usualPass = usual.length > 0 ? 1 : ODD.pass;
      for (const passed of usual.length > 0 ? usual : held) {
        if (usualPass <= odds) break;
        const kept = held.filter(c => c !== passed);
        for (const discarded of out) {
          const swap = usualPass * (chooseDiscard([...kept, discarded], trump) === discarded ? 1 : ODD.discard);
          if (swap > odds) odds = Math.max(odds, swap * called([...kept, discarded]));
        }
      }
    }
    for (const { seat, talk } of v.talk) {
      if (seat === v.seat) continue;
      const i = order.indexOf(seat);
      const would = announce([...played[i], ...hands[i]], trump, 0);
      if (would.on + would.longOn !== talk.on + talk.longOn || would.off + would.longOff !== talk.off + talk.longOff) odds *= ODD.talk;
    }
    return odds;
  };
}

/** What the three players in a trick-taking phase know, in cardplay's bidder-relative terms. */
export function playViewOf(v: SeatView): PlayView {
  const order = [v.bidder, ...defendersOf(v.bidder)];
  const suitOf = SUIT_OF[v.trump!];
  const seen = new Uint8Array(24);
  for (const c of v.hand) seen[c] = 1;
  if (v.seat === v.bidder && v.discarded !== null) seen[v.discarded] = 1;
  const voids = [new Uint8Array(4), new Uint8Array(4), new Uint8Array(4)];
  const tricksWon: [number, number, number] = [0, 0, 0];
  for (const cards of [...v.tricks.map(t => t.cards), v.trick]) {
    for (const { seat, card } of cards) {
      seen[card] = 1;
      const led = suitOf[cards[0].card];
      if (suitOf[card] !== led) voids[order.indexOf(seat)][led] = 1;
    }
  }
  for (const t of v.tricks) tricksWon[order.indexOf(t.winner)]++;
  return {
    trump: v.trump!, me: order.indexOf(v.seat), hand: v.hand, seen, voids, tricksWon,
    trick: v.trick.map(({ seat, card }) => ({ player: order.indexOf(seat), card })),
    odds: oddsFor(v),
  };
}

export function decide(
  d: Decision, view: SeatView, bot: Bot, scores: readonly [number, number], rng: Rng, plans: Plans,
): Action {
  const { strategy, personality } = bot;
  const us = teamOf(view.seat);
  const score: Standing = { us: scores[us], them: scores[1 - us] };
  const card = (kind: 'pass' | 'discard' | 'card', c: Card): Action => ({ kind, card: c });

  switch (d.kind) {
    case 'bid': {
      const call = chooseBid(
        view.hand, view.level, view.bidder > 0 && view.bidder === partnerOf(view.seat), score, strategy, personality, rng,
        view.bids.some(b => b.seat === partnerOf(view.seat)));
      if (call) plans[view.seat] = call.trump;
      return { kind: 'bid', level: call ? call.level : null };
    }
    case 'trump':
      return { kind: 'trump', trump: plans[view.seat] ?? bestTrump(
        view.hand, strategy, personality, rng, view.pepper || (strategy.useScore && facingDefeat(score))).trump };
    case 'pass': return card('pass', choosePass(view.hand, view.trump!));
    case 'discard': return card('discard', chooseDiscard(view.hand, view.trump!));
    case 'talk': return { kind: 'talk', talk: announce(view.hand, view.trump!, (personality.defending + jitter(personality.noise, rng)) / 4) };
    case 'defend': {
      // Nobody folds a real on-suit stop, whatever their temperament.
      if (view.talk.some(t => t.talk.on > 0)) return { kind: 'defend', choice: 'play' };
      return { kind: 'defend', ...defend(view.level, view.trump!, heardStops(view), score, strategy, personality.defending / 2) };
    }
    case 'grant': {
      const holds = handTricks(view.hand, view.trump!, true) - personality.generosity + jitter(personality.noise, rng);
      return { kind: 'grant', yes: grants(view.level, d.tricks, holds, score, strategy) };
    }
    case 'refused': {
      if (d.maxAsk > 0 && asksAgain(view.level, heardStops(view), score, strategy)) return { kind: 'refused', choice: 'ask' };
      const plays = playsAfterRefusal(view.level, heardStops(view) + personality.defending / 2, score, strategy)
        || (personality.calls > 0 && rng() < callsBluff(view.level, heardStops(view), personality));
      return { kind: 'refused', choice: plays ? 'play' : 'fold' };
    }
    case 'card': return card('card', (bot.cards ?? heuristicPlayer)(playViewOf(view)));
  }
}

/** The defenders' stops, added up: partner's as announced, and in no trump mine as I see them. */
export const heardStops = (v: SeatView): number => (v.trump === NO_TRUMP
  ? v.talk.reduce((sum, t) => sum + (t.seat === v.seat ? ownStops(v.hand) : hear(t.talk, NO_TRUMP)), 0)
  : combined(v.talk.map(t => t.talk), v.trump!));
