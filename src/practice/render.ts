// Draws a practice game as HTML. Pure: a session and a little screen state in, a string out.
// Buttons carry data-do (and data-arg); app.ts listens for them.

import { isBigFour } from '../lib/callouts';
import { isHandComplete } from '../lib/gameState';
import { escapeHtml as esc } from '../lib/html';
import { bidToString, historyHtml, scoreColor, scoreRowsHtml, teamHeading, trumpToString } from '../lib/scoreLog';
import { NO_TRUMP, SUIT_OF, POWER, type Card } from '../sim/cards';
import { handCode, nextDecision, partnerOf, seatAfter, teamOf, type Decision, type HandState } from '../sim/hand';
import { isBulletproof, say, type Talk } from '../sim/talk';
import type { Hint } from './hints';
import { reviewHtml, reviewPrompt, type Review } from './reviewView';
import { cardsDown, handNumber, myDecision, myView, onlyMove, outcome, partnerAdvice, partnerCards, sittingOut, type Session } from './session';
import {
  BID_WORDS, NUMBER_WORDS, RANK_SHORT, SUIT_WORDS, TRUMP_WORDS, aBid, bower, cardWords, isRed, plural, printedSuit, sentence,
} from './words';

export interface Screen {
  /** The finished trick is still on the table. */
  holding: boolean;
  talk: Talk;
  hint: Hint | null;
  autoHints: boolean;
  /** The order of the hands in the history. */
  newestFirst: boolean;
  /** One-off message, such as why a card can't be played. */
  notice: string | null;
  confirmingNew: boolean;
  /** A bot has just called trump, or bid with my turn next: a moment to take it in. */
  settling: boolean;
  /** The cards are going round. */
  dealing: boolean;
  /** I looked at my cards before my turn to bid. */
  peeked: boolean;
  /** The finished hand's review, once there is one. */
  review: Review | null;
  /** The "..." menu is open, or "This looks wrong" was tapped in it: copied, or the text to copy by hand if the browser wouldn't. */
  report: 'menu' | 'copied' | { text: string } | null;
  /** What the last draw changed, for effects that play once: the cards dealt, a trick picked up, or a hand finished. */
  just: 'deal' | 'trick' | 'hand' | null;
  /** The seat that has just acted, so what it said can catch the eye. */
  moved: number | null;
}

export { esc };
export const nameOf = (s: Session, seat: number): string => (seat === s.me ? 'You' : esc(s.game.state.players[seat - 1]));
/** "You lead" / "Gus leads". */
export const does = (s: Session, seat: number, verb: string): string => `${nameOf(s, seat)} ${verb}${seat === s.me ? '' : 's'}`;

/**
 * Suits are drawn, not typed: phones take ♥ and ♣ from different fonts, at very different sizes.
 * In suit order (clubs, diamonds, spades, hearts), each filling the same 24-unit box.
 */
const SUIT_SHAPES = [
  'M12 2a4.8 4.8 0 0 1 4.2 7.1 4.8 4.8 0 1 1-2.9 7.5c.2 2.2.9 4 2.2 5.4h-7c1.3-1.4 2-3.2 2.2-5.4a4.8 4.8 0 1 1-2.9-7.5A4.8 4.8 0 0 1 12 2z',
  'M12 2l8 10-8 10-8-10z',
  'M12 2c6.3 5.2 9.4 8.3 9.4 11.8a4.6 4.6 0 0 1-8.1 2.9c.2 2.1.9 3.9 2.2 5.3h-7c1.3-1.4 2-3.2 2.2-5.3a4.6 4.6 0 0 1-8.1-2.9C2.6 10.3 5.7 7.2 12 2z',
  'M12 22C5.2 16.2 2 12.6 2 8.300A5.3 5.3 0 0 1 12 5.7 5.3 5.3 0 0 1 22 8.300C22 12.6 18.8 16.2 12 22z',
];
const suitSvg = (suit: number): string =>
  `<svg class="pt-suit" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${SUIT_SHAPES[suit]}"/></svg>`;

export function cardHtml(card: Card, trump: number | null, cls = '', attrs = ''): string {
  const suit = printedSuit(card);
  const b = bower(card, trump);
  const tag = attrs.includes('data-do') ? 'button' : 'div';
  const role = tag === 'div' ? 'role="img" ' : 'type="button" ';
  const isTrump = trump !== null && trump !== NO_TRUMP && SUIT_OF[trump][card] === trump;
  return `<${tag} class="pc ${isRed(suit) ? 'red' : ''} ${isTrump ? 'trump' : ''} ${cls}" ${role}aria-label="${cardWords(card, trump)}" ${attrs}>`
    + `<b>${RANK_SHORT[card % 6]}</b>${suitSvg(suit)}${b ? `<small>${b}</small>` : ''}</${tag}>`;
}

/** Trump first, then suits with colors alternating, high to low. */
export function sortHand(hand: Card[], trump: number | null): Card[] {
  const t = trump ?? NO_TRUMP;
  const order = [3, 0, 1, 2]; // hearts, clubs, diamonds, spades
  const place = (c: Card) => (SUIT_OF[t][c] === trump ? -1 : order.indexOf(SUIT_OF[t][c]));
  return [...hand].sort((a, b) => place(a) - place(b) || POWER[t][b] - POWER[t][a]);
}

const DOUBLE_MOON = 4;
/** A defender dealt a stop this double moon can't get around. Saying so gives it away, as at a real table. */
export function sayonara(h: HandState, seat: number): boolean {
  if (h.level !== DOUBLE_MOON || h.trump === null || teamOf(seat) === teamOf(h.bidder)) return false;
  const played = [...h.tricks.flatMap(t => t.cards), ...h.trick].filter(c => c.seat === seat).map(c => c.card);
  return isBulletproof([...h.hands[seat - 1], ...played], h.trump);
}

/** What each seat has most recently said, worked out from the hand so it survives a reload. */
export function saying(h: HandState): Record<number, { text: string; quiet?: boolean }> {
  const said: Record<number, { text: string; quiet?: boolean }> = {};
  if (h.trump === null) {
    for (const b of h.bids) {
      said[b.seat] = b.level === null ? { text: 'Pass', quiet: true } : { text: b.level >= 3 ? `${BID_WORDS[b.level]}!`.replace(/^./, c => c.toUpperCase()) : BID_WORDS[b.level] };
    }
    if (h.pepper) said[h.bidder] = { text: 'Takes pepper', quiet: true };
    return said;
  }
  if (h.tricks.length > 0 || (h.play && h.trick.length > 0)) return said;
  if (h.talk.length === 0 && h.play === null) said[h.bidder] = { text: `${sentence(TRUMP_WORDS[h.trump])}!` };
  for (const t of h.talk) said[t.seat] = { text: sayonara(h, t.seat) ? 'Sayonara!' : say(t.talk, h.trump) };
  // Clubs have to be played, so nobody counts stops, but this still gets said.
  if (h.talk.length === 0 && h.play) {
    for (const seat of [1, 2, 3, 4]) if (sayonara(h, seat)) said[seat] = { text: 'Sayonara!' };
  }
  if (h.talk.length < 2) return said;
  const defender = h.speakers.find(x => teamOf(x) !== teamOf(h.bidder)) ?? seatAfter(h.bidder, 1);
  if (h.asked > 0) said[defender] = { text: h.refusedTwo ? 'Just one, then?' : `Give us ${NUMBER_WORDS[h.asked]}?` };
  if (h.granted !== null) said[h.bidder] = { text: h.granted ? `OK, take ${NUMBER_WORDS[h.asked]}.` : 'No.' };
  if (h.play !== null && !h.granted && !(h.play && sayonara(h, defender))) said[defender] = { text: h.play ? 'We\'ll play.' : 'We fold.' };
  return said;
}

export const btn = (text: string, action: string, arg: string | number = '', cls = '', attrs = ''): string =>
  `<button type="button" class="pt-btn ${cls}" data-do="${action}" data-arg="${arg}" ${attrs}>${text}</button>`;

/** `bidder` is only the highest so far until everyone has had a turn. */
const stillBidding = (h: HandState): boolean => nextDecision(h)?.kind === 'bid';

/** Dealer, and what the winning bidder is playing: "5 (heart)". */
export function chips(s: Session, seat: number, h: HandState = s.hand, dealing = false): string {
  const dealer = h.dealer === seat ? '<span class="pt-dealer">Dealer</span>' : '';
  if (dealing || h.bidder !== seat || stillBidding(h)) return dealer;
  const bid = ['4', '5', '6', 'Moon', 'Double'][h.level];
  const words = `Bid ${BID_WORDS[h.level]}${h.trump === null ? '' : `, ${TRUMP_WORDS[h.trump]}`}`;
  const suit = h.trump === null ? '' : h.trump === NO_TRUMP ? 'NT' : suitSvg(h.trump);
  return `${dealer}<span class="pt-chip ${h.trump !== null && h.trump !== NO_TRUMP && isRed(h.trump) ? 'red' : ''}" role="img" aria-label="${words}" title="${words}">${bid}${suit && ` ${suit}`}</span>`;
}

/** Where a seat is on the screen. */
const sideOf = (s: Session, seat: number): string => ['bottom', 'left', 'top', 'right'][(seat - s.me + 4) % 4];

/** Marks cards that are being dealt, with the seat's turn in the deal: 0 on the dealer's left, 3 for the dealer. */
const dealtAt = (s: Session, screen: Screen, seat: number): string =>
  (screen.just === 'deal' ? ` data-dealt style="--turn: ${(seat - s.hand.dealer + 3) % 4}"` : '');

/** The deal: three cards to each player, twice round, from the dealer's left. */
function dealHtml(s: Session, screen: Screen): string {
  if (screen.just !== 'deal') return '';
  const { dealer } = s.hand;
  return `<div class="pt-deal from-${sideOf(s, dealer)}" aria-hidden="true">${Array.from({ length: 8 }, (_, i) =>
    `<div class="to-${sideOf(s, seatAfter(dealer, 1 + i % 4))}" style="--n: ${i}"><i></i><i></i><i></i></div>`).join('')}</div>`;
}

function seatHtml(s: Session, screen: Screen, seat: number, where: 'left' | 'top' | 'right', turn: number | null): string {
  const h = s.hand;
  const said = screen.dealing ? undefined : saying(h)[seat];
  const partnerSitsOut = h.play === true && h.bidder > 0 && seat === partnerOf(h.bidder) && turn !== seat && nextDecision(h)?.kind === 'card';
  const open = seat === h.bidder ? partnerCards(s) : null;
  const cards = open
    ? `<div class="pt-open">${sortHand(open, h.trump).map(c => cardHtml(c, h.trump, 'small')).join('')}</div>`
    : partnerSitsOut ? '<div class="pt-backs" aria-hidden="true"></div>'
      : `<div class="pt-backs"${dealtAt(s, screen, seat)} role="img" aria-label="${plural(h.hands[seat - 1].length, 'card')}">${'<i></i>'.repeat(h.hands[seat - 1].length)}</div>`;
  const thinking = turn === seat && nextDecision(h)?.kind !== 'card';
  const speech = said ? `<span class="${said.quiet ? 'quiet' : ''} ${screen.moved === seat ? 'fresh' : ''} ${said.text === 'Sayonara!' ? 'loud' : ''}">${esc(said.text)}</span>`
    : thinking ? '<span class="pt-dots" aria-hidden="true"><i></i><i></i><i></i></span>'
    : partnerSitsOut ? '<span class="quiet">Sitting out</span>' : '';
  return `<div class="pt-seat ${where} ${turn === seat ? 'turn' : ''} ${partnerSitsOut ? 'out' : ''}">
    <div class="pt-who"><span class="pt-name">${nameOf(s, seat)}</span>${chips(s, seat, s.hand, screen.dealing)}</div>
    ${cards}${open ? '' : `<div class="pt-said">${speech}</div>`}</div>`;
}

/** Six little cards: the bidder's tricks fill in from the left, the defenders' from the right. */
const pile = (bidder: number, defenders: number): string => `<span class="pt-pile" aria-hidden="true">${
  Array.from({ length: 6 }, (_, i) => `<i class="${i < bidder ? 'b' : i >= 6 - defenders ? 'd' : ''}"></i>`).join('')}</span>`;

/** Laid over the middle of the table once a played hand ends: the card that won each trick, and any call-out. */
function recapHtml(s: Session, screen: Screen): string {
  const h = s.hand;
  if (!h.play) return '';
  const o = outcome(s);
  const shout = isBigFour(handCode(h)) ? 'A big four!' : [1, 2, 3, 4].some(x => sayonara(h, x)) ? 'Sayonara!'
    : o.made && h.level >= 3 ? `${sentence(BID_WORDS[h.level])}!` : '';
  const fresh = screen.just === 'hand' ? 'fresh' : '';
  return `<div class="pt-recap ${fresh}">${shout ? `<p class="pt-shout ${fresh}">${shout}</p>` : ''}
    <div class="pt-won" role="group" aria-label="Who won each trick">${h.tricks.map(t => `<div class="${t.winner === h.bidder ? 'b' : ''}">${
      cardHtml(t.cards.find(c => c.seat === t.winner)!.card, h.trump, 'small')}<span>${nameOf(s, t.winner)}</span></div>`).join('')}</div></div>`;
}

function tableHtml(s: Session, screen: Screen): string {
  const h = s.hand;
  const d = nextDecision(h);
  const turn = screen.dealing || screen.holding || screen.settling || !d ? null : d.seat;
  const where = (seat: number) => sideOf(s, seat);
  const last = h.tricks[h.tricks.length - 1];
  const shown = h.trick.length > 0 ? h.trick : screen.holding && last ? last.cards : [];
  const winner = screen.holding && last ? last.winner : null;
  const trick = shown.map((p, i) => cardHtml(p.card, h.trump,
    `at-${where(p.seat)} ${winner ? (p.seat === winner ? 'won' : 'lost') : ''} ${i === shown.length - 1 && screen.moved === p.seat ? 'fresh' : ''}`)).join('');
  // The last trick on its way to whoever won it.
  const pickedUp = screen.just === 'trick' && last && shown.length === 0
    ? `<div class="pt-pickup to-${where(last.winner)}" aria-hidden="true">${last.cards.map(p => cardHtml(p.card, h.trump, `at-${where(p.seat)} ${p.seat === last.winner ? '' : 'lost'}`)).join('')}</div>` : '';

  // The score card has the bid and trump; this has the high bid so far, then the tricks.
  const taken = h.tricks.filter(t => t.winner !== h.bidder).length;
  const won = h.tricks.length - taken;
  const info = screen.dealing ? '' : stillBidding(h) ? (h.bidder === 0 ? '<span>No bids yet</span>' : `<span>High bid <strong>${BID_WORDS[h.level]}</strong> (${nameOf(s, h.bidder)})</span>`)
    : h.play && (d === null || d.kind === 'card') ? `<span>Bidder <strong>${won}</strong> · Defenders <strong>${taken}</strong></span>${pile(won, taken)}` : '';
  const mine = screen.dealing ? undefined : saying(h)[s.me];
  return `<div class="pt-table" data-do="skip">
    <div class="pt-info">${info}</div>
    ${seatHtml(s, screen, seatAfter(s.me, 1), 'left', turn)}
    ${seatHtml(s, screen, partnerOf(s.me), 'top', turn)}
    ${seatHtml(s, screen, seatAfter(s.me, 3), 'right', turn)}
    <div class="pt-trick">${trick}${pickedUp}</div>
    <div class="pt-me ${turn === s.me ? 'turn' : ''}"><span class="pt-name">You</span>${chips(s, s.me, h, screen.dealing)}${mine
      ? `<span class="pt-said"><span class="${mine.quiet ? 'quiet' : ''}">${esc(mine.text)}</span></span>` : ''}</div>
    ${d || screen.holding ? '' : recapHtml(s, screen)}${dealHtml(s, screen)}
  </div>`;
}

/** Once the hand is over, what to do next goes where my cards were. */
function nextHtml(s: Session): string {
  const review = s.log?.actions.length ? btn('Review this hand', 'review', '', 'plain') : '';
  return `<div class="pt-hand pt-next">${s.game.isGameComplete()
    ? btn('Play again', 'again') + review + btn('Game summary', 'summary', '', 'plain')
    : btn('Next hand', 'next') + review}</div>`;
}

function handHtml(s: Session, screen: Screen): string {
  const h = s.hand;
  if (!nextDecision(h) && !screen.holding) return nextHtml(s);
  if (!screen.peeked && (screen.dealing || cardsDown(s) || (screen.settling && nextDecision(h)?.kind === 'bid'))) {
    return `<button type="button" class="pt-hand down" data-do="peek" aria-label="Your cards are face down. Look now."${dealtAt(s, screen, s.me)}>${'<span class="pc back"></span>'.repeat(6)}</button>`;
  }
  const d = screen.dealing || screen.holding || screen.settling || onlyMove(s) ? null : myDecision(s);
  const view = myView(s);
  // Point out the card I was just given, until the tricks start.
  const gift = h.exchanged && h.tricks.length === 0 && h.trick.length === 0
    ? (s.me === h.bidder ? view.passed : view.discarded) : null;
  const tip = screen.hint && 'card' in screen.hint.action ? screen.hint.action.card : null;
  return `<div class="pt-hand" role="group" aria-label="Your cards">${sortHand(view.hand, h.trump).map(c => {
    const cls = [
      d?.kind === 'card' && !d.cards.includes(c) ? 'no' : '',
      tip === c ? 'tip' : '', gift === c ? 'gift' : ''].join(' ');
    const usable = d && 'cards' in d;
    return cardHtml(c, h.trump, cls, usable ? `data-do="card" data-arg="${c}"${d.cards.includes(c) ? '' : ' aria-disabled="true"'}` : '');
  }).join('')}</div>`;
}

/** What everyone is waiting for when it isn't my turn. */
function waiting(s: Session, d: Decision): string {
  const h = s.hand;
  const who = nameOf(s, d.seat);
  if (d.seat === s.me) return d.kind === 'bid' ? 'Nothing beats a double moon, so you pass.' : 'You play your last card.';
  switch (d.kind) {
    case 'bid': return `${who} is thinking about a bid.`;
    case 'trump': return `${who} is choosing trump.`;
    case 'pass': case 'discard': return `${nameOf(s, h.bidder)} and ${nameOf(s, partnerOf(h.bidder))} are swapping cards.`;
    case 'talk': return `${who} is counting stops.`;
    case 'defend': case 'refused': return `${who} is deciding whether to play.`;
    case 'grant': return `${who} is thinking it over.`;
    case 'card': return h.trick.length === 0 ? `${who} is about to lead.` : `${who} is choosing a card.`;
  }
}

/** The latest bid or call, in words. */
function lastCall(s: Session): string {
  const h = s.hand;
  if (h.trump !== null) return h.exchanged || h.talk.length > 0 || h.play ? '' : `${does(s, h.bidder, 'call')} ${TRUMP_WORDS[h.trump]}.`;
  if (h.bidder > 0 && !stillBidding(h)) return h.pepper ? `${does(s, h.bidder, 'take')} pepper.` : `${does(s, h.bidder, 'win')} the bid with ${aBid(h.level)}.`;
  const b = h.bids[h.bids.length - 1];
  return !b ? '' : b.level === null ? `${nameOf(s, b.seat)} ${b.seat === s.me ? 'pass' : 'passes'}.` : `${does(s, b.seat, 'bid')} ${aBid(b.level)}.`;
}

function exchangeNote(s: Session): string {
  const h = s.hand;
  const v = myView(s);
  if (!h.exchanged || h.tricks.length > 0) return '';
  if (s.me === h.bidder) return `${nameOf(s, partnerOf(s.me))} passed you the ${cardWords(v.passed!, h.trump)}.`;
  if (s.me === partnerOf(h.bidder)) return `${nameOf(s, h.bidder)} gave you the ${cardWords(v.discarded!, h.trump)}.`;
  return '';
}

function decisionHtml(s: Session, d: Decision, screen: Screen): string {
  const h = s.hand;
  const tip = screen.hint?.action;
  const t = (yes: boolean) => (yes ? 'tip' : '');
  const ask = (q: string, sub = '') => `<p class="pt-ask">${q}</p>${sub ? `<p class="pt-sub">${sub}</p>` : ''}`;
  const acts = (html: string) => `<div class="pt-acts">${html}</div>`;

  switch (d.kind) {
    case 'bid':
      return ask('Your bid?') + acts(
        btn('Pass', 'bid', '', `plain ${t(tip?.kind === 'bid' && tip.level === null)}`)
        + d.levels.map(l => btn(BID_WORDS[l].replace(/^./, c => c.toUpperCase()), 'bid', l, t(tip?.kind === 'bid' && tip.level === l))).join(''));
    case 'trump':
      return ask(h.pepper ? 'You take pepper. What\'s trump?' : 'You won the bid. What\'s trump?') + acts(
        [3, 0, 1, 2].map(x => btn(`${suitSvg(x)} ${SUIT_WORDS[x].replace(/^./, c => c.toUpperCase())}`, 'trump', x,
          `suit ${isRed(x) ? 'red' : ''} ${t(tip?.kind === 'trump' && tip.trump === x)}`)).join('')
        + btn('No trump', 'trump', NO_TRUMP, `suit ${t(tip?.kind === 'trump' && tip.trump === NO_TRUMP)}`));
    case 'pass': case 'discard': {
      const give = d.kind === 'pass';
      return ask(give ? `Tap a card to pass to ${nameOf(s, h.bidder)}` : 'Tap a card to give up',
        give ? `${nameOf(s, h.bidder)} called ${TRUMP_WORDS[h.trump!]} and plays alone. You get one card back.`
          : `${nameOf(s, partnerOf(s.me))} has chosen a card for you. You'll see it after you give one up.`);
    }
    case 'talk': {
      const parts: Array<[keyof Talk, string]> = h.trump === NO_TRUMP ? [['off', 'Stops'], ['longOff', 'Long stops']]
        : [['on', 'On'], ['longOn', 'Long on'], ['off', 'Off'], ['longOff', 'Long off']];
      if (sayonara(h, s.me)) {
        return ask('You can say "Sayonara!"', 'They can\'t get around your stop, so this double moon is going down.') + acts(btn('Sayonara!', 'talk'));
      }
      const some = parts.some(([k]) => screen.talk[k] > 0);
      return ask('What stops do you have?', 'Tell your partner. The other team can hear you too.')
        + `<div class="pt-stops"><div class="pt-talk">${parts.map(([k, label]) => `<button type="button" data-do="stop" data-arg="${k}" class="${screen.talk[k] ? 'some' : ''}"`
          + ` aria-label="${label}: ${screen.talk[k]}. Tap to add one.">${label}<b>${screen.talk[k]}</b></button>`).join('')}</div>`
        + acts((some ? btn('Clear', 'clear', '', 'plain') : '') + btn(`Say "${say(screen.talk, h.trump)}"`, 'talk')) + '</div>';
    }
    case 'defend': {
      const partner = nameOf(s, partnerOf(s.me));
      const advice = partnerAdvice(s);
      const opinion = advice?.kind !== 'defend' ? '' : advice.choice === 'play' ? 'I\'d play.' : advice.choice === 'fold' ? 'I\'d fold.' : `I'd ask for ${NUMBER_WORDS[advice.tricks!]}.`;
      const is = (choice: string, n?: number) => t(tip?.kind === 'defend' && tip.choice === choice && tip.tricks === n);
      return ask('Will your team play this hand?', `${partner} thinks: "${opinion}"`) + acts(
        btn('Play', 'defend', 'play', is('play'))
        + Array.from({ length: d.maxAsk }, (_, i) => btn(`Ask for ${NUMBER_WORDS[i + 1]}`, 'ask', i + 1, is('ask', i + 1))).join('')
        + btn('Fold', 'defend', 'fold', `plain ${is('fold')}`));
    }
    case 'grant':
      return ask(`They'll fold if you give them ${plural(d.tricks, 'trick')}`, `You'd score ${[4, 5][h.level]} and they'd score ${d.tricks}.`) + acts(
        btn('Agree', 'grant', 'yes', t(tip?.kind === 'grant' && tip.yes)) + btn('Refuse', 'grant', 'no', `plain ${t(tip?.kind === 'grant' && !tip.yes)}`));
    case 'refused':
      return ask(`${nameOf(s, h.bidder)} said no. ${d.maxAsk > 0 ? 'What now?' : 'Play or fold?'}`,
        d.maxAsk > 0 ? 'You can still ask for one.' : '') + acts(
        btn('Play', 'refused', 'play', t(tip?.kind === 'refused' && tip.choice === 'play'))
        + (d.maxAsk > 0 ? btn('Ask for one', 'refused', 'ask', t(tip?.kind === 'refused' && tip.choice === 'ask')) : '')
        + btn('Fold', 'refused', 'fold', `plain ${t(tip?.kind === 'refused' && tip.choice === 'fold')}`));
    case 'card': {
      if (h.trick.length === 0) return ask('Your lead', exchangeNote(s) || 'Play any card.');
      const led = SUIT_OF[h.trump!][h.trick[0].card];
      const must = d.cards.every(c => SUIT_OF[h.trump!][c] === led);
      return ask('Your turn', must ? `Follow suit: play a ${SUIT_WORDS[led].slice(0, -1)}.` : `You have no ${SUIT_WORDS[led]}, so play anything.`);
    }
  }
}

function resultHtml(s: Session, screen: Screen): string {
  const h = s.hand;
  const o = outcome(s);
  const over = s.game.isGameComplete();
  let head = 'Everyone passed';
  let sub = 'No points this time. The deal moves on.';
  if (o.bidder > 0) {
    const bid = h.pepper ? 'a 4' : aBid(h.level);
    if (!h.play) {
      head = `${o.bidder % 2 === s.me % 2 ? 'They' : 'You'} folded`;
      sub = o.defenders > 0 ? `${does(s, o.bidder, 'get')} the bid and the defenders get ${plural(o.defenders, 'free trick')}.` : `${does(s, o.bidder, 'get')} the bid.`;
    } else {
      head = o.made ? `${nameOf(s, o.bidder)} made ${bid}` : `${nameOf(s, o.bidder)} ${s.me === o.bidder ? 'were' : 'was'} set on ${bid}`;
      sub = o.defenders === 0 ? 'The defenders took no tricks, so they lose the value of the bid.' : `The defenders took ${plural(o.defenders, 'trick')}.`;
    }
  }
  const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
  const points = o.bidder > 0 ? `<p class="pt-ask mt-1">Your team ${signed(o.us)}, their team ${signed(o.them)}</p>` : '';
  if (!over) return `<p class="pt-ask text-lg">${head}</p><p class="pt-sub">${sub}</p>${points}${reviewPrompt(s, screen.review)}`;

  const won = s.game.getWinner() === teamOf(s.me);
  const [a, b] = s.game.getScores();
  const [us, them] = teamOf(s.me) === 0 ? [a, b] : [b, a];
  return `<p class="pt-ask text-2xl">${won ? `You win ${us} to ${them}!` : `They win ${them} to ${us}`}</p>
    <p class="pt-sub">${head}. ${sub}</p>
    ${reviewPrompt(s, screen.review)}`;
}

function panelHtml(s: Session, screen: Screen): string {
  const d = nextDecision(s.hand);
  if (screen.confirmingNew) {
    return `<p class="pt-ask">Start a new game?</p><p class="pt-sub">This one will be lost.</p>
      <div class="pt-acts">${btn('Start over', 'setup')}${btn('Keep playing', 'keep', '', 'plain')}</div>`;
  }
  if (!d && !screen.holding) return resultHtml(s, screen);
  if (screen.dealing) return `<p class="pt-ask">${does(s, s.hand.dealer, 'deal')} the cards.</p>`;
  const mine = screen.holding || screen.settling || onlyMove(s) ? null : myDecision(s);
  if (mine) {
    return `${decisionHtml(s, mine, screen)}
      ${screen.notice ? `<p class="pt-hint" role="alert">${esc(screen.notice)}</p>` : ''}
      ${screen.hint ? `<p class="pt-hint"><strong>Hint:</strong> ${esc(screen.hint.text)}
        <label><input type="checkbox" data-do="auto-hints" ${screen.autoHints ? 'checked' : ''}> Hint every turn</label></p>`
    : '<div class="pt-foot"><button type="button" class="pt-link" data-do="hint">Give me a hint</button></div>'}`;
  }
  const call = screen.holding || sittingOut(s) ? '' : lastCall(s);
  if (call || cardsDown(s)) {
    const next = screen.settling && d!.seat === s.me ? 'You\'re next.' : waiting(s, d!);
    const peek = cardsDown(s) && !screen.peeked ? '<p class="pt-sub mt-1">Your cards turn over when you need them. Tap them to look now.</p>' : '';
    return `<p class="pt-ask">${call || next}</p>${call ? `<p class="pt-sub">${next}</p>` : ''}${peek}`;
  }
  const last = s.hand.tricks[s.hand.tricks.length - 1];
  const text = screen.holding && last ? `${does(s, last.winner, 'take')} the trick.` : waiting(s, d!);
  const watching = sittingOut(s);
  return `<p class="pt-ask">${text}</p>
    ${watching ? `<p class="pt-sub">You're sitting out, so you can see ${nameOf(s, s.hand.bidder)}'s cards.</p><div class="pt-acts">${btn('Skip to the result', 'finish', '', 'plain')}</div>`
    : `<p class="pt-sub">${exchangeNote(s)}</p>`}`;
}

/** The "..." in the corner of the panel. What it opens floats over the page, so nothing moves. */
function moreHtml({ report }: Screen): string {
  const inside = report === null ? ''
    : report === 'menu' ? '<button type="button" class="pt-link" data-do="report">This looks wrong</button>'
      : report === 'copied' ? '<p role="status">Copied. Paste it into a message and say what looked wrong.</p>'
        : `<label for="pt-report">Copy this, and say what looked wrong:</label>
          <textarea id="pt-report" readonly rows="5">${esc(report.text)}</textarea>`;
  return `<div class="pt-more"><button type="button" data-do="more" aria-label="More" aria-expanded="${report !== null}"><span aria-hidden="true">•••</span></button>${
    inside && `<div class="pt-pop">${inside}</div>`}</div>`;
}

/** The middle of the score card: who is bidding, then the bid and trump, worded and drawn as the scorer does. */
function statusHtml(s: Session, screen: Screen): string {
  const h = s.hand;
  if (screen.dealing) return `${nameOf(s, h.dealer)} ${h.dealer === s.me ? 'are' : 'is'} dealing`;
  const d = nextDecision(h);
  if (d?.kind === 'bid') return d.seat === s.me ? 'Your bid' : `${nameOf(s, d.seat)} is bidding`;
  if (h.bidder === 0) return 'Everyone passed';
  if (h.trump === null) return h.pepper ? `${does(s, h.bidder, 'take')} pepper` : `${nameOf(s, h.bidder)} bid ${bidToString('456MD'[h.level])}`;
  return `<span role="img" aria-label="${nameOf(s, h.bidder)} bid ${BID_WORDS[h.level]}, ${TRUMP_WORDS[h.trump]}">${
    nameOf(s, h.bidder)} bid ${bidToString('456MD'[h.level])} in ${trumpToString('CDSHN'[h.trump])}</span>`;
}

/** The scorer's history card, my team first. `held`: the hand has been scored but its last trick is still showing. */
function historyCard(s: Session, screen: Screen, held: boolean): string {
  const h = s.hand;
  const mine = teamOf(s.me);
  let hands = s.game.state.hands;
  if (held || nextDecision(h)) {
    // The hand on the table: its dealer, then the bid once trump is called.
    const done = hands.filter(isHandComplete);
    const now = h.bidder > 0 && h.trump !== null ? `${h.dealer}${h.bidder}${'456MD'[h.level]}${'CDSHN'[h.trump]}` : `${h.dealer}`;
    hands = [...(held ? done.slice(0, -1) : done), now];
  }
  return `<section class="pt-history bg-white rounded-lg shadow-sm p-4" aria-label="Game history">${historyHtml({
    newestFirst: screen.newestFirst, heads: [mine, 1 - mine].map(team => teamHeading(s.game.state, team).label),
    rows: scoreRowsHtml(s.game, { newestFirst: screen.newestFirst, first: mine, hands }), button: 'data-do="order"',
  })}</section>`;
}

export function gameHtml(s: Session, screen: Screen): string {
  const scores = s.game.getScores();
  const mine = teamOf(s.me);
  const done = !nextDecision(s.hand);
  const over = done && !screen.holding;
  // The score doesn't move until the last trick has been seen.
  const held = done && screen.holding;
  const o = held || (over && screen.just === 'hand') ? outcome(s) : null;
  const score = (team: number, side: string) => {
    const gain = o ? (team === mine ? o.us : o.them) : 0;
    const now = scores[team];
    const shown = held ? now - gain : now;
    return `<div class="pt-score ${side}"><h2>${esc(s.game.state.teams[team])}</h2><b class="${scoreColor(shown)}"${!held && gain ? ` data-from="${now - gain}"` : ''}>${shown}</b></div>`;
  };
  const panel = `<div class="pt-panel" aria-live="polite">${moreHtml(screen)}${panelHtml(s, screen)}</div>`;
  return `<div class="pt">
    <div class="pt-bar">
      ${score(mine, 'us')}
      <div class="pt-now"><p>Hand ${handNumber(s)}<span class="pt-dealt">: ${nameOf(s, s.hand.dealer)} ${s.hand.dealer === s.me ? 'are' : 'is'} dealer</span></p><p class="pt-status">${statusHtml(s, screen)}</p></div>
      ${score(1 - mine, 'them')}
    </div>
    ${screen.review?.open && !screen.confirmingNew ? reviewHtml(s, screen.review, moreHtml(screen)) : `<div class="pt-play">
      <div class="pt-main">${tableHtml(s, screen)}${handHtml(s, screen)}${panel}</div>
      <div class="pt-side">${historyCard(s, screen, held)}</div>
    </div>`}
  </div>`;
}
