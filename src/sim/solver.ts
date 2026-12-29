// Exact trick-play solver, and the sampling "expert" built on it: practice mode's hints and expert bots.
// Too slow for bulk simulations.

import { POWER, SUIT_OF, legalPlays, shuffle, trickValue, type Card, type Rng } from './cards';
import { heuristicPlayer, type CardPlayer, type PlayView } from './cardplay';

/**
 * Tricks the DEFENDERS take from here with every hand face up and everyone playing perfectly.
 * Player 0 is the bidder. `trick` holds cards already on the table; `next` is to play.
 *
 * Hands are bitmasks over cards sorted by (suit, power), so "is there a higher card" and "are these
 * two cards interchangeable" are cheap. Positions are memoised at trick boundaries, where alpha-beta
 * is restarted with a full window so that every cached value is exact.
 */
export function solveDefenderTricks(
  hands: Card[][],
  trump: number,
  next: number,
  trick: Array<{ player: number; card: Card }> = [],
): number {
  const suitOf = SUIT_OF[trump];
  const power = POWER[trump];
  const all = [...hands.flat(), ...trick.map(t => t.card)]
    .sort((a, b) => suitOf[a] - suitOf[b] || power[a] - power[b]);
  const n = all.length;
  const suits = all.map(c => suitOf[c]);
  const suitMask = [0, 0, 0, 0];
  suits.forEach((s, i) => { suitMask[s] |= 1 << i; });
  const masks = hands.map(h => h.reduce((m, c) => m | (1 << all.indexOf(c)), 0));
  // Position key: owner-independent remaining set, plus leader. Ownership is fixed for the whole
  // search, so the set of cards still live identifies the position exactly.
  const memo = new Map<number, number>();

  const search = (p: number, played: number, led: number, best: number, bestPlayer: number,
    alpha: number, beta: number): number => {
    if (played === 3) {
      const gain = bestPlayer !== 0 ? 1 : 0;
      return gain + search(bestPlayer, 0, -1, -1, bestPlayer, alpha - gain, beta - gain);
    }
    let key = -1;
    if (played === 0) {
      const live = masks[0] | masks[1] | masks[2];
      if (live === 0) return 0;
      key = live * 3 + p;
      const hit = memo.get(key);
      if (hit !== undefined) return hit;
      alpha = -1;
      beta = 99;
    }
    const mine = masks[p];
    const following = led >= 0 ? mine & suitMask[led] : 0;
    const legal = following || mine;
    const others = (masks[0] | masks[1] | masks[2]) & ~mine;
    const maximise = p !== 0;
    let value = maximise ? -1 : 99;
    let above = -1; // last card tried (we go high to low)
    for (let i = n - 1; i >= 0; i--) {
      if (!(legal & (1 << i))) continue;
      // Interchangeable with the card just tried: same suit, nothing live or on the table between.
      if (above >= 0 && suits[above] === suits[i]) {
        const between = ((1 << above) - 1) & ~((1 << (i + 1)) - 1);
        if (!(others & between) && !(best > i && best < above)) { above = i; continue; }
      }
      above = i;
      const suit = led < 0 ? suits[i] : led;
      const beats = best < 0
        || (suits[i] === suits[best] ? i > best : suits[i] === trump);
      masks[p] = mine & ~(1 << i);
      const r = beats
        ? search((p + 1) % 3, played + 1, suit, i, p, alpha, beta)
        : search((p + 1) % 3, played + 1, suit, best, bestPlayer, alpha, beta);
      masks[p] = mine;
      if (maximise) { if (r > value) value = r; if (value > alpha) alpha = value; }
      else { if (r < value) value = r; if (value < beta) beta = value; }
      if (alpha >= beta) break;
    }
    if (key >= 0) memo.set(key, value);
    return value;
  };

  let led = -1;
  let best = -1;
  let bestPlayer = next;
  for (const t of trick) {
    const i = all.indexOf(t.card);
    if (led < 0) led = suits[i];
    if (best < 0 || (suits[i] === suits[best] ? i > best : suits[i] === trump)) {
      best = i;
      bestPlayer = t.player;
    }
  }
  return search(next, trick.length, led, best, bestPlayer, -1, 99);
}

export interface Guess { hands: Card[][]; odds: number }

/** Guesses at the hidden cards: `n` random deals that fit the known voids, each with how well it fits what people did. */
export function guessDeals(view: PlayView, n: number, rng: Rng): Guess[] {
  const unseen: Card[] = [];
  for (let c = 0; c < 24; c++) if (!view.seen[c]) unseen.push(c);
  const others = [1, 2].map(i => (view.me + i) % 3);
  const need = others.map(p => view.hand.length - (view.trick.some(t => t.player === p) ? 1 : 0));
  const suitOf = SUIT_OF[view.trump];
  const guesses: Guess[] = [];
  for (let attempt = 0; attempt < n * 3 && guesses.length < n; attempt++) {
    shuffle(unseen, rng);
    const hands: Card[][] = [[], [], []];
    hands[view.me] = view.hand.slice();
    const out: Card[] = [];
    for (const c of unseen) {
      const k = others.findIndex((p, i) => hands[p].length < need[i] && !view.voids[p][suitOf[c]]);
      (k < 0 ? out : hands[others[k]]).push(c);
    }
    if (others.every((p, k) => hands[p].length === need[k])) guesses.push({ hands, odds: view.odds ? view.odds(hands, out) : 1 });
  }
  return guesses;
}

/** `n` of the guesses, evenly spread in proportion to their odds. */
function pickDeals(guesses: Guess[], n: number, rng: Rng): Card[][][] {
  const step = guesses.reduce((sum, g) => sum + g.odds, 0) / n;
  const picked: Card[][][] = [];
  let mark = step * rng();
  let sum = 0;
  for (const g of guesses) {
    sum += g.odds;
    while (picked.length < n && mark < sum) { picked.push(g.hands); mark += step; }
  }
  return picked;
}

/** Defenders' tricks from here if I play `card` and everyone then follows the rules of thumb, seeing only their own cards. */
function blindTricks(view: PlayView, world: Card[][], card: Card): number {
  const { trump } = view;
  const hands = world.map(h => h.slice());
  // Everyone knows what has been played. I also know my own cards, which the others mustn't.
  const known = view.seen.slice();
  for (const c of view.hand) known[c] = 0;
  const voids = view.voids.map(v => v.slice());
  const tricksWon: [number, number, number] = [0, 0, 0];
  let trick = view.trick.slice();
  let next = view.me;
  let play: Card | null = card;
  while (hands[next].length > 0) {
    const hand = hands[next];
    const seen = known.slice();
    for (const c of hand) seen[c] = 1;
    const c: Card = play ?? heuristicPlayer({ trump, me: next, hand, trick, seen, voids, tricksWon });
    play = null;
    hand.splice(hand.indexOf(c), 1);
    known[c] = 1;
    trick.push({ player: next, card: c });
    const led = SUIT_OF[trump][trick[0].card];
    if (SUIT_OF[trump][c] !== led) voids[next][led] = 1;
    next = (next + 1) % 3;
    if (trick.length < 3) continue;
    next = trick.reduce((a, b) => (trickValue(b.card, led, trump) > trickValue(a.card, led, trump) ? b : a)).player;
    tricksWon[next]++;
    trick = [];
  }
  return tricksWon[1] + tricksWon[2];
}

/**
 * How many tricks better a surprising play must be, with nobody seeing the other hands, to replace the usual one.
 * Holding back a card that would win now needs more: over real deals a defender's ace gains 0.7 tricks by being
 * played, and ducking a low lead is at best about even (docs/bot-strategy.md).
 */
const CLEARLY = 0.1;
const CLEARLY_HOLD_BACK = 0.3;

/** Guesses judged for each deal solved: judging one is much cheaper. */
const GUESSES = 8;
/** And for settling a disagreement with the rule of thumb, which is rare. */
const SECOND_LOOK = 30;

/**
 * Sample `worlds` deals that fit, solve each with the cards face up, and take the best card. Face-up play always
 * knows where the winners are, so it is too ready to hold one back. Its pick therefore replaces the rule of
 * thumb only if it is also clearly better when everyone plays the rest seeing just their own cards.
 */
export function expertPlayer(worlds: number, rng: Rng): CardPlayer {
  return view => {
    const led = view.trick.length ? SUIT_OF[view.trump][view.trick[0].card] : null;
    const legal = legalPlays(view.hand, led, view.trump);
    if (legal.length === 1) return legal[0];
    const totals = legal.map(() => 0);
    const guesses = guessDeals(view, worlds * GUESSES, rng);
    for (const hands of pickDeals(guesses, worlds, rng)) {
      legal.forEach((card, i) => {
        const h = hands.map(x => x.slice());
        h[view.me].splice(h[view.me].indexOf(card), 1);
        const trick = [...view.trick, { player: view.me, card }];
        const tricks = solveDefenderTricks(h, view.trump, (view.me + 1) % 3, trick);
        totals[i] += view.me === 0 ? -tricks : tricks;
      });
    }
    let best = 0;
    for (let i = 1; i < legal.length; i++) if (totals[i] > totals[best]) best = i;
    const usual = heuristicPlayer(view);
    const pick = legal[best];
    if (pick === usual || guesses.length === 0) return usual;
    const fresh = guessDeals(view, worlds * SECOND_LOOK, rng);
    // Rough fits hardly count, so skip them. The error allows for a few good fits outweighing the rest.
    const good = Math.max(...fresh.map(g => g.odds)) / 20;
    let [weight, sum, squares] = [0, 0, 0];
    const gains = fresh.filter(g => g.odds >= good).map(({ hands, odds }) => {
      const gain = (blindTricks(view, hands, pick) - blindTricks(view, hands, usual)) * (view.me === 0 ? -1 : 1);
      weight += odds;
      sum += odds * gain;
      return { gain, odds };
    });
    const gain = sum / weight;
    for (const g of gains) squares += (g.odds * (g.gain - gain)) ** 2;
    const error = Math.sqrt(squares) / weight;
    const beats = (card: Card) => led !== null
      && view.trick.every(t => trickValue(card, led, view.trump) > trickValue(t.card, led, view.trump));
    return gain >= Math.max(beats(usual) && !beats(pick) ? CLEARLY_HOLD_BACK : CLEARLY, 2 * error) ? pick : usual;
  };
}
