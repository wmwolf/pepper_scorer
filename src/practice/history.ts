// The record of one hand: the deal and everything anyone did. It can rebuild the hand at any point, for the
// review, and packs into a short code that can be pasted into a message.

import type { Card } from '../sim/cards';
import { act, nextDecision, startHand, type Action, type Decision, type HandState } from '../sim/hand';

export interface HandLog {
  dealer: number;
  pepper: boolean;
  /** Seats that speak for their team on defense. */
  speakers: number[];
  /** Team scores before the hand (seats 1 & 3, then 2 & 4). */
  scores: [number, number];
  dealt: Card[][];
  actions: Action[];
  /** Hints shown, by the number of actions before them. */
  hints: Array<{ at: number; action: Action; text: string }>;
}

export const newLog = (h: HandState, scores: readonly [number, number]): HandLog => ({
  dealer: h.dealer, pepper: h.pepper, speakers: h.speakers.slice(), scores: [scores[0], scores[1]],
  dealt: h.hands.map(x => x.slice()), actions: [], hints: [],
});

/** The hand as it stood after `steps` actions. */
export function replay(log: HandLog, steps = log.actions.length): HandState {
  const h = startHand(log.dealer, log.pepper, log.dealt, log.speakers);
  for (const action of log.actions.slice(0, steps)) act(h, action);
  return h;
}

// --- As text ---------------------------------------------------------------------------------------
// PEP1.<me><dealer><pepper>.<scores>.<24 cards, seat by seat>.<actions>. A card is a letter, a to x, and the
// rules say what each action is, so only its value is written.

const TAG = 'PEP1';
const letter = (c: Card): string => String.fromCharCode(97 + c);
const cardAt = (ch: string): Card => ch.charCodeAt(0) - 97;

function write(a: Action): string {
  switch (a.kind) {
    case 'bid': return a.level === null ? '-' : String(a.level);
    case 'trump': return String(a.trump);
    case 'pass': case 'discard': case 'card': return letter(a.card);
    case 'talk': return [a.talk.on, a.talk.longOn, a.talk.off, a.talk.longOff].join('');
    case 'grant': return a.yes ? 'y' : 'n';
    case 'defend': return a.choice === 'ask' ? String(a.tricks) : a.choice[0];
    case 'refused': return a.choice[0];
  }
}

function read(d: Decision, next: () => string): Action {
  const ch = next();
  const choice = ch === 'p' ? 'play' : ch === 'f' ? 'fold' : 'ask';
  switch (d.kind) {
    case 'bid': return { kind: 'bid', level: ch === '-' ? null : Number(ch) };
    case 'trump': return { kind: 'trump', trump: Number(ch) };
    case 'pass': case 'discard': case 'card': return { kind: d.kind, card: cardAt(ch) };
    case 'talk': return { kind: 'talk', talk: { on: Number(ch), longOn: Number(next()), off: Number(next()), longOff: Number(next()) } };
    case 'grant': return { kind: 'grant', yes: ch === 'y' };
    case 'defend': return choice === 'ask' ? { kind: 'defend', choice, tricks: Number(ch) } : { kind: 'defend', choice };
    case 'refused': return { kind: 'refused', choice };
  }
}

export const encodeHand = (log: HandLog, me: number): string => [
  TAG, `${me}${log.dealer}${log.pepper ? 1 : 0}`, log.scores.join(','), log.dealt.flat().map(letter).join(''), log.actions.map(write).join(''),
].join('.');

/** Throws if the code is damaged: every action is checked against the rules. */
export function decodeHand(code: string): { me: number; log: HandLog } {
  const [tag, seats, scores, cards, moves = ''] = code.trim().split('.');
  if (tag !== TAG || !/^[1-4][1-4][01]$/.test(seats ?? '') || !/^-?\d+,-?\d+$/.test(scores ?? '') || new Set(cards?.match(/[a-x]/g)).size !== 24) {
    throw new Error('Not a hand code');
  }
  const [us, them] = scores.split(',').map(Number);
  const me = Number(seats[0]);
  const log: HandLog = {
    dealer: Number(seats[1]), pepper: seats[2] === '1', speakers: [me], scores: [us, them],
    dealt: [0, 1, 2, 3].map(i => [...cards.slice(i * 6, i * 6 + 6)].map(cardAt)), actions: [], hints: [],
  };
  const h = replay(log);
  let at = 0;
  while (at < moves.length) {
    const d = nextDecision(h);
    if (!d) throw new Error('The code has moves left over');
    const action = read(d, () => moves[at++] ?? '');
    act(h, action);
    log.actions.push(action);
  }
  return { me, log };
}
