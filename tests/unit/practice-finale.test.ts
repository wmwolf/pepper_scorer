import { describe, expect, it } from 'vitest';
import { seededRng } from '../../src/lib/awardRng';
import { isHandComplete } from '../../src/lib/gameState';
import { asksForPizza, consolation, finaleHtml } from '../../src/practice/finale';
import { hint } from '../../src/practice/hints';
import { botMove, dealNext, myDecision, myView, newSession, restore, save, submit, type Session } from '../../src/practice/session';
import { nextDecision, teamOf } from '../../src/sim/hand';

/** A whole game, with bots of every sort. Returns it with the number of tricks played. */
function game(seed: number): { s: Session; played: number } {
  const rng = seededRng(seed);
  const s = newSession(rng, [
    { skill: 'expert', style: 'cautious' }, { skill: 'beginner', style: 'wildcard' }, { skill: 'regular', style: 'dreamer' }]);
  let played = 0;
  for (;;) {
    while (nextDecision(s.hand)) {
      const d = myDecision(s);
      if (d) submit(s, hint(d, myView(s), s.game.getScores(), rng).action); else botMove(s, rng);
    }
    played += s.hand.tricks.length;
    if (s.game.isGameComplete()) return { s, played };
    dealNext(s, rng);
  }
}

describe('the end of a practice game', () => {
  const games = [1, 2, 3, 4, 5, 6].map(game);

  it('counts every trick, and keeps the count when saved', () => {
    for (const { s, played } of games) {
      expect(s.tricks!.reduce((a, b) => a + b)).toBe(played);
      expect(restore(save(s))!.tricks).toEqual(s.tricks);
    }
  });

  it('says who won, who the bots were and how everyone did', () => {
    const results = new Set<boolean>();
    for (const { s } of games) {
      const html = finaleHtml(s);
      const won = s.game.getWinner() === teamOf(s.me);
      results.add(won);
      expect(html).not.toMatch(/undefined|NaN|null/);
      expect(html.includes('🏆</span>')).toBe(won);
      expect(html.includes('🌧️')).toBe(!won);
      for (const words of ['Cautious expert', 'Unpredictable beginner', 'Moon-chasing regular', 'Game Statistics', 'Tricks']) expect(html).toContain(words);
      // Everyone's bids add up to the hands that were bid on.
      const bids = [...html.matchAll(/<\/th>\s*<td>(\d+)<\/td>/g)].map(m => Number(m[1]));
      expect(bids).toHaveLength(4);
      expect(bids.reduce((a, b) => a + b)).toBe(s.game.state.hands.filter(h => isHandComplete(h) && h[1] !== '0').length);
    }
    expect(results.size).toBe(2);
  }, 30000);

  it('asks for pizza after some wins, and never after a loss', () => {
    const wins = Array.from({ length: 400 }, (_, i) => asksForPizza([`11${i}`, '224HP1'], true)).filter(Boolean).length;
    expect(wins).toBeGreaterThan(70);
    expect(wins).toBeLessThan(130);
    expect(Array.from({ length: 50 }, (_, i) => asksForPizza([`11${i}`], false))).not.toContain(true);
    for (const { s } of games) {
      const won = s.game.getWinner() === teamOf(s.me);
      expect(finaleHtml(s).includes('buymeacoffee')).toBe(asksForPizza(s.game.state.hands.filter(isHandComplete), won));
    }
  });

  it('leaves tricks out of a game that began before they were counted', () => {
    const old = JSON.parse(save(games[0]!.s));
    delete old.tricks;
    const back = restore(JSON.stringify(old))!;
    expect(back.tricks).toBeNull();
    expect(finaleHtml(back)).not.toContain('Tricks</th>');
  });

  it('is kind about a close one', () => {
    expect(consolation(40, 43)).toContain('So close');
    expect(consolation(-3, 42)).toContain('Below zero');
  });
});
