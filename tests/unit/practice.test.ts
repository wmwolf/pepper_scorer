// Practice mode without a browser: whole games, saving, hints, and what the person is allowed to see.

import { describe, it, expect } from 'vitest';
import { seededRng } from '@/lib/awardRng';
import { parseHand } from '@/sim/cards';
import { act, nextDecision, partnerOf, startHand, viewFor, type HandState } from '@/sim/hand';
import { hint } from '@/practice/hints';
import { gameHtml, type Screen } from '@/practice/render';
import { SKILLS, STYLES, describePlayer, readChoices, type Choices, type SkillName, type StyleName } from '@/practice/table';
import { NOTHING } from '@/sim/talk';
import {
  botMove, cardsDown, dealNext, handNumber, myDecision, myView, newSession, outcome, partnerAdvice, partnerCards,
  restore, save, sittingOut, submit, type Session,
} from '@/practice/session';

/** Play to the end, taking every hint, calling `look` before each move. */
function playThrough(seed: number, look: (s: Session) => Session | void = () => {}, choices?: Choices): { s: Session; hints: string[] } {
  const rng = seededRng(seed);
  let s = newSession(rng, choices);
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
      JSON.stringify({ ...good, hand: null }), JSON.stringify({ ...good, bots: [null, null, null, null] }),
      JSON.stringify({ ...good, moods: ['x', 'x', 'x', 'x'] })]) expect(restore(bad), String(bad)).toBeNull();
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
          holding, talk: NOTHING, hint: null, autoHints: false, newestFirst: false, notice: null, confirmingNew: false,
          settling: false, dealing: false, peeked: false, moved: null, just: null, report: null, review: null,
        };
        const html = gameHtml(s, screen);
        expect(html).not.toMatch(/undefined|NaN|null|\[object/);
        expect(html).not.toContain('<img');
      }
    });
  }, 30000);

  it('deals three at a time, twice round, from the dealer\'s left', () => {
    const s = newSession(seededRng(12));
    const screen: Screen = {
      holding: false, talk: NOTHING, hint: null, autoHints: false, newestFirst: false, notice: null, confirmingNew: false,
      settling: false, dealing: true, peeked: false, moved: null, just: 'deal', report: null, review: null,
    };
    const html = gameHtml(s, screen);
    const where = (seat: number) => ['bottom', 'left', 'top', 'right'][(seat - s.me + 4) % 4];
    const order = [...html.matchAll(/class="to-(\w+)" style="--n: \d">(<i><\/i>){3}</g)].map(m => m[1]);
    const round = [1, 2, 3, 4].map(n => where((s.hand.dealer + n - 1) % 4 + 1));
    expect(order).toEqual([...round, ...round]);
    expect(order[3]).toBe(where(s.hand.dealer));
    expect(html.match(/pc back/g)).toHaveLength(6); // nobody sees a card yet
    expect(html).not.toContain('data-do="bid"');
    expect(html).not.toMatch(/Takes pepper|pt-chip/);
    expect(gameHtml(s, { ...screen, just: null })).not.toContain('pt-deal '); // a redraw doesn't deal again
  });

  it('keeps my cards face down until I need them, and shows who won the bid', () => {
    const screen: Screen = {
      holding: false, talk: NOTHING, hint: null, autoHints: false, newestFirst: false, notice: null, confirmingNew: false,
      settling: false, dealing: false, peeked: false, moved: null, just: null, report: null, review: null,
    };
    let down = 0;
    playThrough(5, s => {
      const html = gameHtml(s, screen);
      const h = s.hand;
      if (cardsDown(s)) {
        down++;
        expect(html).toContain('data-do="peek"');
        expect(html.match(/pc back/g)).toHaveLength(6);
        expect(gameHtml(s, { ...screen, peeked: true })).not.toContain('pc back');
      } else expect(html).not.toContain('pc back');
      if (myDecision(s) || h.trump !== null || h.bids.some(b => b.seat === s.me)) expect(cardsDown(s)).toBe(false);
      // The bid is marked on the table once it's won, and stays there with the recap of who won each trick.
      const d = nextDecision(h);
      expect(html.includes('pt-chip')).toBe(h.bidder > 0 && d?.kind !== 'bid');
      expect(html).toContain('pt-table'); // it stays put from the deal to the result
      expect(html.includes('pt-recap')).toBe(d === null && h.play === true);
      if (!d && h.play) expect(html.match(/class="pc /g)).toHaveLength(6);
      if (nextDecision(h)?.kind === 'bid') expect(html).not.toContain('the bid with');
    });
    expect(down).toBeGreaterThan(5);
  });

  it('counts scores up from what they were, once, and picks up only a finished trick', () => {
    const quiet: Screen = {
      holding: false, talk: NOTHING, hint: null, autoHints: false, newestFirst: false, notice: null, confirmingNew: false,
      settling: false, dealing: false, peeked: false, moved: null, just: null, report: null, review: null,
    };
    let counted = 0;
    playThrough(5, s => {
      const d = nextDecision(s.hand);
      expect(gameHtml(s, quiet)).not.toMatch(/data-from|pt-pickup/);
      // The score waits until the last trick has been seen, in the score card and the history alike.
      if (!d && s.hand.tricks.length === 6) {
        const shown = (html: string) => [...html.matchAll(/<b[^>]*>(-?\d+)<\/b><\/div>/g)].slice(0, 2).map(m => Number(m[1]));
        const o = outcome(s);
        const [us, them] = shown(gameHtml(s, quiet));
        const early = gameHtml(s, { ...quiet, holding: true });
        expect(shown(early)).toEqual([us - o.us, them - o.them]);
        expect(early.split('<tr').length).toBeLessThanOrEqual(gameHtml(s, quiet).split('<tr').length);
      }
      if (d) {
        const picked = gameHtml(s, { ...quiet, just: 'trick' }).includes('pt-pickup');
        expect(picked).toBe(s.hand.tricks.length > 0 && s.hand.trick.length === 0);
        return;
      }
      const from = [...gameHtml(s, { ...quiet, just: 'hand' }).matchAll(/data-from="(-?\d+)">(-?\d+)</g)].map(m => Number(m[2]) - Number(m[1]));
      const o = outcome(s);
      expect(from).toEqual([o.us, o.them].filter(n => o.bidder > 0 && n !== 0));
      counted += from.length;
    });
    expect(counted).toBeGreaterThan(5);
  });

  it('plays a full game with every skill and style, each at the seat it was chosen for', () => {
    const skills = Object.keys(SKILLS) as SkillName[];
    const styles = Object.keys(STYLES) as StyleName[];
    styles.forEach((style, i) => {
      const skill = skills[i % 3]!;
      const choices: Choices = [{ skill, style }, { skill: 'regular', style: 'cautious' }, { skill: 'beginner', style: 'surprise' }];
      const moods = new Set<string>();
      const { s } = playThrough(20 + i, now => { moods.add(now.moods[partnerOf(now.me) - 1]!); }, choices);
      expect(s.bots[partnerOf(s.me) - 1]).toEqual({ skill, style });
      expect(s.bots[s.me % 4]).toEqual({ skill: 'regular', style: 'cautious' });
      expect(s.bots[(s.me + 2) % 4]!.skill).toBe('beginner');
      if (style === 'wildcard') expect(moods.size).toBeGreaterThan(1);
      else expect([...moods]).toEqual([style]);
      expect(moods).not.toContain('wildcard');
    });
  }, 60000);

  it('remembers bot choices, and survives nonsense', () => {
    const mine: Choices = [{ skill: 'expert', style: 'wildcard' }, { skill: 'surprise', style: 'surprise' }, { skill: 'beginner', style: 'stubborn' }];
    expect(readChoices(JSON.stringify(mine))).toEqual(mine);
    for (const bad of [null, '', '[]', '[1,2,3]', '[null,null,null]', JSON.stringify([...mine.slice(1), { skill: 'toString', style: 'balanced' }])]) {
      expect(readChoices(bad)).toEqual(Array(3).fill({ skill: 'regular', style: 'balanced' }));
    }
    expect(describePlayer({ skill: 'expert', style: 'aggressive' })).toBe('an aggressive expert');
  });

  it('explains why a long suit with no bower is not the call', () => {
    const mine = parseHand('AH QH 10H 9H 9C KS');
    const rest = Array.from({ length: 24 }, (_, c) => c).filter(c => !mine.includes(c));
    const hand = startHand(4, false, [mine, rest.slice(0, 6), rest.slice(6, 12), rest.slice(12)]);
    const h = hint(nextDecision(hand)!, viewFor(hand, 1), [0, 0], () => 0.5);
    expect(h.action).toEqual({ kind: 'bid', level: 0 });
    expect(h.text).toContain('With no trump');
    expect(h.text).toContain('a lot of hearts, but neither bower');
  });

  it('owns up when a bid is a coin flip', () => {
    const bidHint = (cards: string, scores: [number, number] = [0, 0], first: Array<number | null> = []) => {
      const mine = parseHand(cards);
      const rest = Array.from({ length: 24 }, (_, c) => c).filter(c => !mine.includes(c));
      const hand = startHand(4 - first.length, false, [mine, rest.slice(0, 6), rest.slice(6, 12), rest.slice(12)]);
      for (const level of first) act(hand, { kind: 'bid', level });
      return hint(nextDecision(hand)!, viewFor(hand, 1), scores, () => 0.5).text;
    };
    expect(bidHint('JC KC 9C KH JD KS')).toMatch(/^Bid 4\..*close call.*one time in four, so a pass is reasonable too/);
    expect(bidHint('JC KC 9C AH JD KS')).toMatch(/^Bid 4\./);
    expect(bidHint('JC KC 9C AH JD KS')).not.toContain('close call');

    // A made bid can still lose, and that can make a moon better than a 5.
    const strong = 'JS JC KS QS KD JD';
    expect(bidHint(strong)).toMatch(/^Bid 5\./);
    expect(bidHint(strong, [30, 41])).toMatch(/^Bid a moon\..*A 5 is safer, but with them at 41, one trick wins them the game/);
    expect(bidHint(strong, [38, 41])).toMatch(/^Bid 5\./);
    expect(bidHint(strong, [38, 41])).not.toContain('Careful');
    expect(bidHint('JC KC 9C KH JD KS', [20, 40])).toMatch(/^Pass\..*might make a 4, but with them at 40, taking two tricks wins them the game anyway/);

    // No bower: being desperate isn't reason enough for a poor hand. A likely set beats letting them win.
    expect(bidHint('KD 10D 9D AH JC KS', [30, 41])).toMatch(/^Pass\./);
    expect(bidHint('QH 10H 9H KS 9C 10D', [25, 38], [0, null, null])).toMatch(/^Bid 5\..*probably go set, but their 4 would win them the game/);
    expect(bidHint('QH 10H 9H KS 9C 10D', [25, 41], [0, null, null])).toMatch(/^Pass\./);
  });

  it('describes stops the way players do', () => {
    const talkHint = (cards: string) => {
      const mine = parseHand(cards);
      const rest = Array.from({ length: 24 }, (_, c) => c).filter(c => !mine.includes(c));
      const hand = startHand(4, false, [rest.slice(0, 6), mine, rest.slice(6, 12), rest.slice(12)]);
      act(hand, { kind: 'bid', level: 3 });
      for (let i = 0; i < 3; i++) act(hand, { kind: 'bid', level: null });
      act(hand, { kind: 'trump', trump: 2 });
      for (const kind of ['pass', 'discard'] as const) act(hand, { kind, card: hand.hands[kind === 'pass' ? 2 : 0][0] });
      return hint(nextDecision(hand)!, viewFor(hand, 2), [0, 0], () => 0.5).text;
    };
    expect(talkHint('KH 9H AD 10D 9D QC')).toBe(
      'Say "one off and one long off." The ace of diamonds, three deep, is one long off and the king of hearts, guarded, is one off.');
    expect(talkHint('JS 9S 9H 9D 10D QC')).toBe('Say "one on." The right bower (jack of spades) is one on.');
  });
});
