// Bots answering the questions hand.ts asks. A bot sees only its SeatView, never the other hands.

import { SUIT_OF, type Card, type Rng } from './cards';
import { heuristicPlayer, type CardPlayer, type PlayView } from './cardplay';
import { chooseDiscard, choosePass, handTricks } from './evaluate';
import { defendersOf, partnerOf, teamOf, type Action, type Decision, type SeatView } from './hand';
import {
  asksAgain, bestTrump, chooseBid, defend, facingDefeat, grants, jitter, playsAfterRefusal,
  type Personality, type Standing, type Strategy,
} from './strategy';
import { announce, hear } from './talk';

export interface Bot {
  strategy: Strategy;
  personality: Personality;
  cards?: CardPlayer;
}

/** The trump each seat had in mind when it bid. Losing it is harmless: the bot thinks again. */
export type Plans = Record<number, number>;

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
      const plays = playsAfterRefusal(view.level, heardStops(view) + personality.defending / 2, score, strategy);
      return { kind: 'refused', choice: plays ? 'play' : 'fold' };
    }
    case 'card': return card('card', (bot.cards ?? heuristicPlayer)(playViewOf(view)));
  }
}

/** The defenders' stops as announced, added up. */
export const heardStops = (v: SeatView): number => v.talk.reduce((sum, t) => sum + hear(t.talk, v.trump!), 0);
