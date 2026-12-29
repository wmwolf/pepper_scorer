// Trick play: three players (the bidder and the two defenders), six tricks, bidder leads first.
//
// `playOut` enforces the rules and delegates each card to a `CardPlayer`. `heuristicPlayer` is the
// rule-of-thumb player the simulator uses; `solver.ts` provides a much stronger (and ~10,000x
// slower) one used only to measure how much the rules of thumb give away.

/* eslint-disable no-unused-vars -- the base rule misreads parameter names in function types */
import { HAND_SIZE, NO_TRUMP, POWER, SUIT_OF, legalPlays, trickValue, type Card } from './cards';

/** Everything one player can legitimately know when choosing a card. Player 0 is the bidder. */
export interface PlayView {
  trump: number;
  /** 0 = bidder, 1 = defender to the bidder's left, 2 = defender to the bidder's right. */
  me: number;
  hand: Card[];
  /** Cards on the table this trick, in play order, with who played them. */
  trick: Array<{ player: number; card: Card }>;
  /** seen[card] = 1 for my own cards, every card played so far, and (bidder only) my discard. */
  seen: Uint8Array;
  /** voids[player][suit] = 1 once that player has failed to follow that (effective) suit. */
  voids: Uint8Array[];
  tricksWon: [number, number, number];
}

export type CardPlayer = (view: PlayView) => Card;

export interface PlayResult {
  /** Tricks taken by the defending team (what the scorer app asks for). */
  defenderTricks: number;
}

export function playOut(
  hands: [Card[], Card[], Card[]],
  trump: number,
  bidderDiscard: Card | null,
  players: [CardPlayer, CardPlayer, CardPlayer],
): PlayResult {
  const live = hands.map(h => h.slice());
  const seen = live.map((h, i) => {
    const s = new Uint8Array(24);
    for (const c of h) s[c] = 1;
    if (i === 0 && bidderDiscard !== null) s[bidderDiscard] = 1;
    return s;
  });
  const voids = [new Uint8Array(4), new Uint8Array(4), new Uint8Array(4)];
  const tricksWon: [number, number, number] = [0, 0, 0];
  let leader = 0;

  for (let t = 0; t < HAND_SIZE; t++) {
    const trick: PlayView['trick'] = [];
    let ledSuit: number | null = null;
    let best = -1;
    let winner = leader;
    for (let i = 0; i < 3; i++) {
      const p = (leader + i) % 3;
      const hand = live[p];
      const card = players[p]({ trump, me: p, hand, trick, seen: seen[p], voids, tricksWon });
      const legal = legalPlays(hand, ledSuit, trump);
      if (!legal.includes(card)) throw new Error('Illegal play from card player');
      hand.splice(hand.indexOf(card), 1);
      const suit = SUIT_OF[trump][card];
      if (ledSuit === null) ledSuit = suit;
      else if (suit !== ledSuit) voids[p][ledSuit] = 1;
      const value = trickValue(card, ledSuit, trump);
      if (value > best) { best = value; winner = p; }
      trick.push({ player: p, card });
      for (const s of seen) s[card] = 1;
    }
    tricksWon[winner]++;
    leader = winner;
  }
  return { defenderTricks: tricksWon[1] + tricksWon[2] };
}

/** Who can still take a trick away from me: both defenders, or for a defender just the bidder. */
const rivalsOf = (me: number): number[] => (me === 0 ? [1, 2] : [0]);

/**
 * Counting cards: the chance that no rival holds a card of this suit that beats it (trumping aside).
 * Uses what has been played, who has run out of the suit, and that some unseen cards are out of play
 * in the bidder's partner's hand.
 */
function chance(card: Card, view: PlayView, rivals = rivalsOf(view.me)): number {
  const suitOf = SUIT_OF[view.trump];
  const power = POWER[view.trump];
  let higher = 0;
  let unseen = 0;
  for (let c = 0; c < 24; c++) {
    if (view.seen[c]) continue;
    unseen++;
    if (suitOf[c] === suitOf[card] && power[c] > power[card]) higher++;
  }
  if (higher === 0) return 1;
  let held = 0; // cards in the hands of rivals who may still have the suit
  for (const p of rivals) {
    if (view.voids[p][suitOf[card]]) continue;
    held += view.hand.length - (view.trick.some(t => t.player === p) ? 1 : 0);
  }
  let none = 1;
  for (let i = 0; i < higher; i++) none *= Math.max(0, unseen - held - i) / (unseen - i);
  return none;
}

/** No rival can beat it in its own suit. */
const isBoss = (card: Card, view: PlayView, rivals?: number[]): boolean => chance(card, view, rivals) === 1;

function unseenIn(suit: number, view: PlayView): number {
  const suitOf = SUIT_OF[view.trump];
  let n = 0;
  for (let c = 0; c < 24; c++) if (!view.seen[c] && suitOf[c] === suit) n++;
  return n;
}

/**
 * What a card is worth KEEPING — used to pick discards and losing plays (lowest goes first).
 * Trumps and boss cards are kept; a guarded king/queen is worth more than a bare one.
 */
function keepValue(card: Card, view: PlayView): number {
  const suitOf = SUIT_OF[view.trump];
  const power = POWER[view.trump];
  const suit = suitOf[card];
  if (suit === view.trump) return 50 + power[card];
  if (isBoss(card, view, [0, 1, 2].filter(p => p !== view.me))) return 30 + power[card];
  const mates = view.hand.filter(c => c !== card && suitOf[c] === suit);
  let v = power[card];
  // Does throwing this card strip the guard from a high card I still hold? If so, hang on to it.
  const top = mates.length ? Math.max(...mates.map(c => power[c])) : 0;
  if (mates.length === 1 && top === 5) v += 8;
  if (mates.length === 2 && top === 4) v += 3;
  // A suit that can no longer be led against me is dead weight.
  if (unseenIn(suit, view) === 0) v += 20;
  return v;
}

const minBy = (cards: Card[], f: (_c: Card) => number): Card => {
  let best = cards[0];
  let bestV = Infinity;
  for (const c of cards) { const v = f(c); if (v < bestV) { bestV = v; best = c; } }
  return best;
};

function bidderLead(view: PlayView): Card {
  const { trump, hand } = view;
  const suitOf = SUIT_OF[trump];
  const power = POWER[trump];
  const trumps = hand.filter(c => suitOf[c] === trump);
  const side = hand.filter(c => suitOf[c] !== trump);
  const bosses = side.filter(c => isBoss(c, view));
  const suitLength = (c: Card) => hand.filter(x => suitOf[x] === suitOf[c]).length;

  if (trump !== NO_TRUMP && trumps.length > 0) {
    const trumpsOut = unseenIn(trump, view) > 0 && !(view.voids[1][trump] && view.voids[2][trump]);
    if (trumpsOut) {
      const topTrump = minBy(trumps, c => -power[c]);
      // 1. Draw trump from the top while I hold the boss.
      if (isBoss(topTrump, view)) return topTrump;
      // 2. No boss trump: with length, knock the high one out; short, cash side winners first.
      if (trumps.length >= 3) return topTrump;
      if (bosses.length > 0) return minBy(bosses, suitLength);
      if (side.length > 0) return minBy(side, c => -chance(c, view));
      return topTrump;
    }
  }
  // 3. Trump is drawn (or none exists): run winners, short suits first, then give up a loser
  //    while trumps remain to get back in.
  if (bosses.length > 0) return minBy(bosses, c => suitLength(c) * 10 - power[c]);
  // No sure winner: lead the likeliest, which is often the last card of a suit already led out.
  if (side.length > 0) return minBy(side, c => -chance(c, view) * 100 - suitLength(c) * 5);
  return minBy(trumps, c => -power[c]);
}

function defenderLead(view: PlayView): Card {
  const { trump, hand } = view;
  const suitOf = SUIT_OF[trump];
  const power = POWER[trump];
  const side = hand.filter(c => suitOf[c] !== trump);
  const pool = side.length > 0 ? side : hand;
  // Cash a winner the bidder can still follow to; a boss in the bidder's void just gets ruffed.
  const live = pool.filter(c => isBoss(c, view) && !(trump !== NO_TRUMP && view.voids[0][suitOf[c]] && !view.voids[0][trump]));
  if (live.length > 0) return minBy(live, c => hand.filter(x => suitOf[x] === suitOf[c]).length);
  if (trump !== NO_TRUMP) {
    const topTrump = hand.filter(c => suitOf[c] === trump && isBoss(c, view));
    if (topTrump.length > 0) return topTrump[0];
  }
  // Next best: a card the bidder probably can't beat.
  const likeliest = minBy(pool, c => -chance(c, view));
  if (chance(likeliest, view) >= 0.5) return likeliest;
  return minBy(pool, c => keepValue(c, view) - power[c] * 0.1);
}

function follow(view: PlayView): Card {
  const { trump, hand, trick, me } = view;
  const power = POWER[trump];
  const ledSuit = SUIT_OF[trump][trick[0].card];
  const legal = legalPlays(hand, ledSuit, trump);
  if (legal.length === 1) return legal[0];

  let best = trick[0];
  for (const t of trick) if (trickValue(t.card, ledSuit, trump) > trickValue(best.card, ledSuit, trump)) best = t;
  const bestValue = trickValue(best.card, ledSuit, trump);
  const winners = legal.filter(c => trickValue(c, ledSuit, trump) > bestValue);
  const dump = () => minBy(legal, c => keepValue(c, view));
  if (winners.length === 0) return dump();

  const cheapest = minBy(winners, c => trickValue(c, ledSuit, trump));
  const last = trick.length === 2;
  const partnerWinning = me !== 0 && best.player !== 0;
  if (last) return partnerWinning ? dump() : cheapest;

  if (me !== 0) {
    if (partnerWinning) {
      // Partner led and the bidder is still to play: cover only if partner's card can be beaten.
      if (isBoss(best.card, view)) return dump();
      const boss = winners.find(c => isBoss(c, view));
      return boss !== undefined ? boss : dump();
    }
    // Bidder led, partner still to play: win it now, as cheaply as will do the job.
    return cheapest;
  }
  const toPlay = 3 - trick[0].player;
  // Bidder in the middle seat: use a certain winner if there is one, else the highest contender.
  const boss = winners.find(c => isBoss(c, view, [toPlay]));
  return boss !== undefined ? boss : minBy(winners, c => -power[c]);
}

export const heuristicPlayer: CardPlayer = view => {
  if (view.hand.length === 1) return view.hand[0];
  if (view.trick.length > 0) return follow(view);
  return view.me === 0 ? bidderLead(view) : defenderLead(view);
};
