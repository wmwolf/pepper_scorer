import { describe, expect, it } from 'vitest';
import { seededRng } from '../../src/lib/awardRng';
import { decodeHand, encodeHand, newLog, replay, type HandLog } from '../../src/practice/history';
import { reportText } from '../../src/practice/report';
import { choices, judge, winChance } from '../../src/practice/review';
import { botVerdictText, reviewHtml, verdictText, worstMistake, type Review } from '../../src/practice/reviewView';
import { botMove, dealNext, myDecision, myView, newSession, restore, save, submit, type Session } from '../../src/practice/session';
import { hint } from '../../src/practice/hints';
import { cardName, deal, parseHand } from '../../src/sim/cards';
import { nextDecision, startHand, viewFor } from '../../src/sim/hand';

/** Play `n` hands, me following hints (or not, when `odd` says so). */
function hands(seed: number, n: number, each: (s: Session) => void): void {
  const rng = seededRng(seed);
  let s = newSession(rng);
  for (let i = 0; i < n; i++) {
    while (nextDecision(s.hand)) {
      const d = myDecision(s);
      if (!d) { botMove(s, rng); continue; }
      const pick = 'cards' in d && rng() < 0.4 ? { kind: d.kind, card: d.cards[0]! } : hint(d, myView(s), s.game.getScores(), rng).action;
      submit(s, pick);
    }
    each(s);
    if (s.game.isGameComplete()) s = newSession(rng); else dealNext(s, rng);
  }
}

describe('the record of a hand', () => {
  it('rebuilds the hand, and survives being packed into a code', () => {
    hands(3, 40, s => {
      expect(replay(s.log!)).toEqual(s.hand);
      const code = encodeHand(s.log!, s.me);
      expect(code).toMatch(/^PEP1\.[\w.,-]+$/);
      const back = decodeHand(code);
      expect(back.me).toBe(s.me);
      expect(back.log).toEqual({ ...s.log!, hints: [] });
      expect(reportText(s)).toContain(code);
    });
  }, 30000);

  it('refuses a damaged code', () => {
    hands(4, 1, s => {
      const code = encodeHand(s.log!, s.me);
      expect(() => decodeHand(code.replace('PEP1', 'PEP9'))).toThrow();
      expect(() => decodeHand(`${code}a`)).toThrow();
      expect(() => decodeHand('hello')).toThrow();
    });
  });

  it('keeps a game that was saved before there were records', () => {
    const s = newSession(seededRng(5));
    const old = JSON.parse(save(s));
    delete old.log;
    delete old.before;
    old.version = 2;
    const back = restore(JSON.stringify(old))!;
    expect(back.log).toBeNull();
    expect(reportText(back)).toContain('Pepper practice');
    expect(back.hand).toEqual(s.hand);
  });
});

describe('the review', () => {
  it('judges every real choice of every seat, the same way each time', () => {
    const seen = new Set<string>();
    hands(6, 6, s => {
      for (const seat of [1, 2, 3, 4]) {
        for (const at of choices(s.log!, seat)) {
          const j = judge(s.log!, at);
          expect(j.seat).toBe(seat);
          seen.add(j.verdict);
          expect(verdictText(j)).not.toMatch(/undefined|NaN|null/);
          expect(botVerdictText(j, 'Walt')).not.toMatch(/undefined|NaN|null|your choice/);
          if (j.verdict !== 'same') expect(judge(s.log!, at)).toEqual(j);
        }
      }
    });
    expect(seen).toContain('same');
    expect(seen).toContain('fine');
  }, 60000);

  it('never depends on cards the player could not see', () => {
    const rng = seededRng(8);
    const dealt = deal(rng);
    const at = (hands: number[][]): HandLog => ({
      ...newLog(startHand(4, false, hands, [1]), [0, 0]), actions: [{ kind: 'bid', level: 2 }],
    });
    expect(viewFor(replay(at(dealt), 0), 1).hand).toEqual(dealt[0]);
    expect(judge(at([dealt[0]!, dealt[3]!, dealt[1]!, dealt[2]!]), 0)).toEqual(judge(at(dealt), 0));
  });

  // Right, left, ace, king, queen of spades and an ace: as good as it gets.
  const strong = parseHand('JS JC AS KS QS AH');
  const rest = Array.from({ length: 24 }, (_, c) => c).filter(c => !strong.includes(c));
  const opening = (level: number | null, hints: HandLog['hints'] = []): HandLog => ({
    ...newLog(startHand(4, false, [strong, rest.slice(0, 6), rest.slice(6, 12), rest.slice(12)], [1]), [30, 30]),
    actions: [{ kind: 'bid', level }], hints,
  });
  const review = (log: HandLog): Review => ({ open: false, step: null, items: [judge(log, 0)], total: 1, bots: [], botsTotal: 0, perfect: null });

  it('calls passing a near-perfect hand a mistake, and says what it cost', () => {
    const worst = worstMistake(review(opening(null)))!;
    expect(worst.verdict).toBe('mistake');
    expect(worst.chance!.best - worst.chance!.mine).toBeGreaterThan(0.1);
    expect(verdictText(worst)).toMatch(/^Better: Bid .* won the game \d+% of the time/);
  });

  it('shows what a bot got wrong in the review, but never brings it up unasked', () => {
    hands(11, 1, s => {
      const bot = s.me === 1 ? 2 : 1;
      const blunder = { ...judge(opening(null), 0), seat: bot };
      const r: Review = { open: true, step: null, items: [], total: 0, bots: [blunder], botsTotal: 1, perfect: null };
      expect(worstMistake(r)).toBeNull();
      const name = s.game.state.players[bot - 1]!;
      const html = reviewHtml(s, r);
      expect(html).toContain('What the bots got wrong');
      expect(html).toContain(`${name} passed`);
      expect(html).toContain(`using only what ${name} could see`);
      expect(reviewHtml(s, { ...r, botsTotal: 2 })).toContain('Looking over the bots');
      expect(reviewHtml(s, { ...r, bots: [{ ...blunder, verdict: 'same' }] })).toContain('The bots made no mistakes');
    });
  });

  it('never points a finger at someone who followed a hint', () => {
    const followed = opening(null, [{ at: 0, action: { kind: 'bid', level: null }, text: 'Pass.' }]);
    expect(worstMistake(review(followed))).toBeNull();
    expect(verdictText(judge(followed, 0))).toContain('A hint suggested this');
  });

  it('knows a won game from a lost one, and is even-handed', () => {
    expect(winChance(42, 30)).toBe(1);
    expect(winChance(43, 44)).toBe(0);
    expect(winChance(0, 0)).toBe(0.5);
    for (const [a, b] of [[10, 30], [-12, 5], [41, 20], [38, 41], [42, 42]] as const) {
      expect(winChance(a, b) + winChance(b, a)).toBeCloseTo(1);
    }
    for (let x = -30; x < 41; x++) expect(winChance(x + 1, 12)).toBeGreaterThan(winChance(x, 12));
  });
});

describe('hands reported as wrong', () => {
  /** What the hint says next in a reported hand, over several samplings. */
  const advice = (code: string) => {
    const { me, log } = decodeHand(code);
    const h = replay(log);
    return Array.from({ length: 12 }, (_, i) => hint(nextDecision(h)!, viewFor(h, me), log.scores, seededRng(i + 1)));
  };
  const cards = (code: string) => new Set(advice(code).map(h => ('card' in h.action ? cardName(h.action.card) : h.action.kind)));

  it('takes the trick with the ace instead of ducking and hoping', () => {
    expect([...cards('PEP1.110.11,11.vlmriepjxkdascqghfwtbuno.--0-3xb10200010puvswiglhtn')]).toEqual(['AS']);
  });

  it('keeps the queen that guards a king, and lets go of the weaker suit', () => {
    expect([...cards('PEP1.140.24,17.fjxpkmstivnlcdoqhguwbear.-0--3un00100020puhxig')]).toEqual(['9S']);
  });

  it('throws the ten from an ace, king and ten, not the king', () => {
    expect([...cards('PEP1.441.7,-4.ndwxmuklrchvitjpsgbaoqef.3id00110011puvaik')]).toEqual(['10C']);
  });

  it('passes rather than bid a 4 that hands them the game for one trick', () => {
    const { log } = decodeHand('PEP1.120.27,41.dvruclqbomjagwhxekfptins.0---1ue10100000puijfag');
    const h = replay(log, 0);
    const says = (scores: [number, number]) => hint(nextDecision(h)!, viewFor(h, 3), scores, seededRng(1));
    expect(says([27, 41]).action).toEqual({ kind: 'bid', level: null });
    expect(says([27, 41]).text).toContain('with them at 41, one trick wins them the game anyway');
  });
});
