// Practice mode without a browser: whole games, saving, hints, and what the person is allowed to see.

import { describe, it, expect } from 'vitest';
import { seededRng } from '@/lib/awardRng';
import { act, nextDecision, partnerOf, type HandState } from '@/sim/hand';
import { hint } from '@/practice/hints';
import { gameHtml, type Screen } from '@/practice/render';
import { NOTHING } from '@/sim/talk';
import {
  botMove, dealNext, handNumber, myDecision, myView, newSession, outcome, partnerAdvice, partnerCards,
  restore, save, sittingOut, submit, type Session,
} from '@/practice/session';

/** Play to the end, taking every hint, calling `look` before each move. */
function playThrough(seed: number, look: (s: Session) => Session | void = () => {}): { s: Session; hints: string[] } {
  const rng = seededRng(seed);
  let s = newSession(rng);
  const hints: string[] = [];
  for (let i = 0; i < 20000; i++) {
    s = look(s) ?? s;
    if (!nextDecision(s.hand)) {
      if (s.game.isGameComplete()) return { s, hints };
      dealNext(s, rng);
      continue;
    }
    const d = myDecision(s);
    if (!d) { botMove(s, rng); continue; }
    const h = hint(d, myView(s), s.game.getScores(), rng);
    hints.push(`${d.kind}: ${h.text}`);
    submit(s, h.action); // throws if the hint is illegal
  }
  throw new Error('Game did not finish');
}

describe('practice game', () => {
  it('plays whole games on hints alone, every one legal and explained', () => {
    const kinds = new Set<string>();
    for (let seed = 1; seed <= 4; seed++) {
      const { s, hints } = playThrough(seed);
      expect(Math.max(...s.game.getScores())).toBeGreaterThanOrEqual(42);
      for (const h of hints) {
        expect(h).toMatch(/^\w+: [A-Z].*[."]$/);
        expect(h).not.toMatch(/undefined|NaN|null/);
        kinds.add(h.split(':')[0]!);
      }
    }
    expect([...kinds]).toEqual(expect.arrayContaining(['bid', 'trump', 'pass', 'discard', 'talk', 'defend', 'card']));
  }, 30000);

  it('can be saved and restored before any move', () => {
    const straight = playThrough(7).s.game.state.hands;
    const reloaded = playThrough(7, s => {
      const back = restore(save(s));
      expect(back).not.toBeNull();
      return back!;
    }).s.game.state.hands;
    expect(reloaded).toEqual(straight);
  }, 30000);

  it('ignores a save it cannot read', () => {
    const good = JSON.parse(save(newSession(seededRng(1))));
    for (const bad of [null, '', '{', '[]', '{}', JSON.stringify({ ...good, version: 99 }), JSON.stringify({ ...good, me: 7 }),
      JSON.stringify({ ...good, hand: null })]) expect(restore(bad), String(bad)).toBeNull();
  });

  it('shows partner\'s cards only while you sit out, and never asks you to act then', () => {
    let watched = 0;
    for (const seed of [2, 3]) {
      playThrough(seed, s => {
        const cards = partnerCards(s);
        if (!sittingOut(s)) { expect(cards).toBeNull(); return; }
        watched++;
        expect(s.hand.bidder).toBe(partnerOf(s.me));
        expect(cards).toEqual(s.hand.hands[s.hand.bidder - 1]);
        expect(myDecision(s)).toBeNull();
      });
    }
    expect(watched).toBeGreaterThan(0);
  }, 30000);

  it('you always speak for your team when it defends, and partner has an opinion', () => {
    let asked = 0;
    playThrough(5, s => {
      const d = nextDecision(s.hand);
      if (d?.kind !== 'defend' && d?.kind !== 'refused') return;
      if (s.hand.bidder % 2 === s.me % 2) return;
      asked++;
      expect(d.seat).toBe(s.me);
      expect(partnerAdvice(s)?.kind).toBe(d.kind);
    });
    expect(asked).toBeGreaterThan(0);
  }, 30000);

  it('scores each hand once and numbers hands correctly', () => {
    let last = 0;
    let total = 0;
    const { s } = playThrough(6, now => {
      if (nextDecision(now.hand)) { expect(handNumber(now)).toBe(last + 1); return; }
      last = handNumber(now);
      const o = outcome(now);
      if (o.bidder) total += o.us + o.them;
    });
    expect(s.game.getScores().reduce((a, b) => a + b)).toBe(total);
  }, 30000);

  it('a hint never depends on cards the player cannot see', () => {
    const s = newSession(seededRng(11));
    const d = nextDecision(s.hand)!;
    const text = (hand: HandState) => hint(d, { ...myView({ ...s, hand }), seat: s.me }, [0, 0], seededRng(1)).text;
    const shuffled = JSON.parse(JSON.stringify(s.hand)) as HandState;
    const others = [1, 2, 3, 4].filter(x => x !== s.me).map(x => x - 1);
    const spare = shuffled.hands[others[0]!]!;
    shuffled.hands[others[0]!] = shuffled.hands[others[1]!]!;
    shuffled.hands[others[1]!] = spare;
    act(shuffled, d.kind === 'trump' ? { kind: 'trump', trump: 3 } : { kind: 'bid', level: null });
    act(s.hand, d.kind === 'trump' ? { kind: 'trump', trump: 3 } : { kind: 'bid', level: null });
    expect(text(shuffled)).toBe(text(s.hand));
  });

  it('draws every position cleanly, and escapes names from a tampered save', () => {
    playThrough(9, s => {
      s.game.state.players = s.game.state.players.map((n, i) => (i === s.me - 1 ? n : '<img src=x>'));
      for (const holding of [false, s.hand.tricks.length > 0 && s.hand.trick.length === 0]) {
        const screen: Screen = {
          holding, picked: null, talk: NOTHING, hint: null, autoHints: false, notice: null, awards: null, confirmingNew: false,
        };
        const html = gameHtml(s, screen);
        expect(html).not.toMatch(/undefined|NaN|null|\[object/);
        expect(html).not.toContain('<img');
      }
    });
  }, 30000);
});
