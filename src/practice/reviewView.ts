// The review of a finished hand, as HTML: a summary of my choices, then the hand step by step with every card showing.

import { say } from '../sim/talk';
import type { Card } from '../sim/cards';
import { nextDecision, partnerOf, seatAfter, teamOf, type Action, type HandState } from '../sim/hand';
import { replay, type HandLog } from './history';
import { btn, cardHtml, chips, does, esc, nameOf, sortHand } from './render';
import { MISTAKE, type Judged } from './review';
import { outcome, type Session } from './session';
import { BID_WORDS, NUMBER_WORDS, TRUMP_WORDS, cardWords, plural } from './words';

export interface Review {
  /** Is it on screen? It's worked out in the background either way, for the prompt. */
  open: boolean;
  /** How many actions have been taken in the position shown; null for the summary. */
  step: number | null;
  /** My choices so far judged, and how many there are. */
  items: Judged[];
  total: number;
  /** Tricks for the defenders with every card showing. */
  perfect: number | null;
}

/** "Bid 4", "Played the ten of hearts". */
function label(a: Action, trump: number | null): string {
  switch (a.kind) {
    case 'bid': return a.level === null ? 'Passed' : `Bid ${BID_WORDS[a.level]}`;
    case 'trump': return `Called ${TRUMP_WORDS[a.trump]}`;
    case 'pass': return `Passed the ${cardWords(a.card, trump)}`;
    case 'discard': return `Gave up the ${cardWords(a.card, trump)}`;
    case 'talk': return `Said "${say(a.talk, trump).replace(/\.$/, '')}"`;
    case 'grant': return a.yes ? 'Agreed to free tricks' : 'Refused free tricks';
    case 'defend': case 'refused': return a.choice === 'ask' ? `Asked for ${NUMBER_WORDS[a.kind === 'defend' ? a.tricks ?? 1 : 1]}` : a.choice === 'play' ? 'Played on' : 'Folded';
    case 'card': return `Played the ${cardWords(a.card, trump)}`;
  }
}

const lower = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);
const percent = (p: number): string => `${Math.round(100 * p)}%`;
const costly = (j: Judged): boolean => j.verdict === 'slip' || j.verdict === 'mistake';
const cost = (j: Judged): number => (j.chance ? j.chance.best - j.chance.mine : 0);

/** The one choice worth pointing out unasked. Never one a hint suggested. */
export const worstMistake = (r: Review): Judged | null => r.items
  .filter(j => j.verdict === 'mistake' && !j.followedHint && cost(j) >= MISTAKE).sort((a, b) => cost(b) - cost(a))[0] ?? null;

/** What to make of one of my choices. */
export function verdictText(j: Judged): string {
  if (j.verdict === 'same') return `Good choice. ${j.why}`;
  if (j.verdict === 'note') return `The hint would have been: ${j.why}`;
  if (j.verdict === 'fine') {
    return cost(j) < -0.03 ? `This looks better than the hint would have been: ${j.why}`
      : `Fine: it makes little difference. The hint would have been: ${j.why}`;
  }
  const made = j.made ? ` ${label(j.mine, null)} was made ${percent(j.made.mine)} of the time, and ${lower(label(j.best, null))} ${percent(j.made.best)}.` : '';
  const chances = percent(j.chance!.mine) === percent(j.chance!.best)
    ? `this was worth about ${Math.max(1, Math.round(j.points ?? 0))} more point${Math.round(j.points ?? 0) > 1 ? 's' : ''} than your choice`
    : `your choice won the game ${percent(j.chance!.mine)} of the time and this one ${percent(j.chance!.best)}`;
  return `${j.followedHint ? 'A hint suggested this, but looking again there was something better. ' : ''}Better: ${j.why} `
    + `Played out many times, using only what you could see, ${chances}.${made}`;
}

/** Separates the decision from how it turned out, for my own bids. */
function luck(s: Session, r: Review): string {
  const o = outcome(s);
  const bid = r.items.find(j => j.mine.kind === 'bid' && j.mine.level !== null && j.mine.level === s.hand.level);
  if (!bid || o.bidder !== s.me || !s.hand.play || r.items.length < r.total) return '';
  if (o.made) return costly(bid) ? 'The bid was a risky one, and you got away with it.' : '';
  return costly(bid) || r.items.some(costly) ? '' : 'Nothing you did looks wrong: you were just unlucky.';
}

const MARK = { same: '✓', fine: '✓', note: '·', slip: '!', mistake: '✗' } as const;
const MEANS = { same: 'good', fine: 'fine', note: 'note', slip: 'small slip', mistake: 'mistake' } as const;

/** Everyone's cards at this point. Cards already played stay in place, faded. */
function board(s: Session, h: HandState, shown: { trick: Card[]; mine: Card | null; tip: Card | null }): string {
  const played = [...h.tricks.flatMap(t => t.cards), ...h.trick];
  return `<div class="pt-board">${[s.me, seatAfter(s.me, 1), partnerOf(s.me), seatAfter(s.me, 3)].map(seat => {
    const gone = played.filter(p => p.seat === seat).map(p => p.card);
    const cards = sortHand([...h.hands[seat - 1], ...gone], h.trump).map(c => cardHtml(c, h.trump, ['small',
      shown.trick.includes(c) ? 'now' : gone.includes(c) ? 'gone' : '', shown.tip === c ? 'tip' : '', shown.mine === c ? 'mine' : ''].join(' ')));
    return `<div class="pt-row ${teamOf(seat) === teamOf(s.me) ? 'us' : ''}"><div><b>${nameOf(s, seat)}</b> ${chips(s, seat, h)}</div><div class="pt-cards">${cards.join('')}</div></div>`;
  }).join('')}</div>`;
}

function summary(s: Session, log: HandLog, r: Review, more: string): string {
  const trump = s.hand.trump;
  const waiting = r.items.length < r.total;
  const row = (j: Judged) => `<button type="button" class="pt-choice ${j.verdict}" data-do="step" data-arg="${j.at + 1}">
    <b aria-label="${MEANS[j.verdict]}">${MARK[j.verdict]}</b><span>${esc(label(j.mine, trump))}</span></button>`;
  const bad = r.items.filter(costly).sort((a, b) => cost(b) - cost(a));
  const rest = r.items.filter(j => !costly(j));
  const o = outcome(s);
  const taken = o.defenders;
  const hindsight = r.perfect === null || !s.hand.play ? ''
    : `If everyone had seen every card, the defenders would have taken ${plural(r.perfect, 'trick')}. They took ${r.perfect === taken ? 'exactly that' : NUMBER_WORDS[taken] === 'no' ? 'none' : NUMBER_WORDS[taken]}.`;
  const lucky = luck(s, r);
  return `<p class="pt-ask">The deal</p>${board(s, replay(log, 0), { trick: [], mine: null, tip: null })}
    <div class="pt-panel" aria-live="polite">${more}
      <p class="pt-ask">${waiting ? 'Looking over your choices…' : bad.length ? 'What to look at' : r.total ? 'No mistakes that I can see' : 'You had nothing to decide this hand'}</p>
      ${lucky ? `<p class="pt-sub">${lucky}</p>` : ''}
      ${bad.map(j => `${row(j)}<p class="pt-why">${esc(verdictText(j))}</p>`).join('')}
      ${rest.length ? `<p class="pt-sub mt-2">${bad.length ? 'Your other choices' : 'Your choices'}. Tap one to see it.</p><div class="pt-choices">${rest.map(row).join('')}</div>` : ''}
      ${hindsight && !waiting ? `<p class="pt-sub mt-2">${hindsight}</p>` : ''}
      <div class="pt-acts">${btn('Step through it', 'step', 0)}${btn('Done', 'review-close', '', 'plain')}</div>
    </div>`;
}

function stepHtml(s: Session, log: HandLog, r: Review, step: number, more: string): string {
  const h = replay(log, step);
  const action = step > 0 ? log.actions[step - 1] : null;
  const seat = action ? nextDecision(replay(log, step - 1))!.seat : 0;
  const j = r.items.find(x => x.at === step - 1);
  const justTook = action?.kind === 'card' && h.trick.length === 0 ? h.tricks[h.tricks.length - 1] : null;
  const trick = (justTook ? justTook.cards : h.trick).map(p => p.card);
  const cardOf = (a: Action | undefined | null) => (a && 'card' in a ? a.card : null);
  const differs = j && cardOf(j.best) !== cardOf(j.mine);
  const words = action ? `${nameOf(s, seat)} ${esc(lower(label(action, h.trump)))}.` : 'The cards are dealt.';
  const won = justTook ? ` ${does(s, justTook.winner, 'take')} the trick.` : '';
  const taken = h.tricks.filter(t => t.winner !== h.bidder).length;
  const last = log.actions.length;
  return `<p class="pt-ask">${h.play && h.trump !== null ? `Bidder ${h.tricks.length - taken} · Defenders ${taken}` : h.trump === null ? 'Bidding' : 'Before the tricks'}</p>
    ${board(s, h, { trick, mine: seat === s.me ? cardOf(action) : null, tip: differs ? cardOf(j.best) : null })}
    <div class="pt-panel" aria-live="polite">${more}
      <div class="pt-acts pt-steps">${btn('Back', 'step', step - 1, 'plain', step === 0 ? 'disabled' : '')}<span>${step} of ${last}</span>${btn('Next', 'step', step + 1, '', step === last ? 'disabled' : '')}</div>
      <p class="pt-ask mt-2">${words}${won}</p>
      ${j ? `<p class="${costly(j) ? 'pt-hint' : 'pt-sub mt-1'}">${esc(verdictText(j))}</p>` : ''}
      <div class="pt-acts">${btn('Summary', 'review', '', 'plain')}${btn('Done', 'review-close', '', 'plain')}</div>
    </div>`;
}

/** `more` is the "..." menu, for the corner of the panel. */
export const reviewHtml = (s: Session, r: Review, more = ''): string =>
  `<div class="pt-review">${r.step === null ? summary(s, s.log!, r, more) : stepHtml(s, s.log!, r, r.step, more)}</div>`;

/** For the result screen: an offer to look, louder when something clearly went wrong. */
export function reviewPrompt(s: Session, r: Review | null): string {
  const worst = r && worstMistake(r);
  return worst ? `<p class="pt-hint">One choice hurt your chances: you ${esc(lower(label(worst.mine, s.hand.trump)))}.
    <button type="button" class="pt-link" data-do="step" data-arg="${worst.at + 1}">See why</button></p>` : '';
}
