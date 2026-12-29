// Exact trick-play solver and the sampling "expert" built on it. QA only: this exists to measure how
// much the fast heuristics give away, not to run bulk simulations.

import { POWER, SUIT_OF, legalPlays, shuffle, type Card, type Rng } from './cards';
import type { CardPlayer, PlayView } from './cardplay';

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

/** Deal the unseen cards to the other two players consistently with known voids. */
function sampleWorld(view: PlayView, rng: Rng): Card[][] | null {
  const unseen: Card[] = [];
  for (let c = 0; c < 24; c++) if (!view.seen[c]) unseen.push(c);
  const others = [1, 2].map(i => (view.me + i) % 3);
  const need = others.map(p => view.hand.length - (view.trick.some(t => t.player === p) ? 1 : 0));
  const suitOf = SUIT_OF[view.trump];
  for (let attempt = 0; attempt < 200; attempt++) {
    shuffle(unseen, rng);
    const hands: Card[][] = [[], [], []];
    hands[view.me] = view.hand.slice();
    for (const c of unseen) {
      for (let k = 0; k < 2; k++) {
        const p = others[k];
        if (hands[p].length < need[k] && !view.voids[p][suitOf[c]]) { hands[p].push(c); break; }
      }
    }
    if (others.every((p, k) => hands[p].length === need[k])) return hands;
  }
  return null;
}

/** Perfect-information Monte Carlo: sample `worlds` consistent deals, solve each, play the best card. */
export function expertPlayer(worlds: number, rng: Rng): CardPlayer {
  return view => {
    const led = view.trick.length ? SUIT_OF[view.trump][view.trick[0].card] : null;
    const legal = legalPlays(view.hand, led, view.trump);
    if (legal.length === 1) return legal[0];
    const totals = legal.map(() => 0);
    for (let w = 0; w < worlds; w++) {
      const hands = sampleWorld(view, rng);
      if (!hands) continue;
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
    return legal[best];
  };
}
