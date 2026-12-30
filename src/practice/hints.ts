// Hints: what a good player would do here, and why, in words a learner can use.
//
// The advice comes from the tuned strategy with no misjudgement, and card play from the solver over
// sampled deals, so a hint only ever uses what the player can see. Every reason must be TRUE of the
// position; when none of the usual ones fits, say plainly that it came from trying the hands out.

import { seededRng } from '../lib/awardRng';
import { decide, heardStops, playViewOf } from '../sim/bots';
import { heuristicPlayer } from '../sim/cardplay';
import { ACE, KING, LEFT, NO_TRUMP, POWER, SUIT_OF, bySuit, legalPlays, trickValue, type Card, type Rng } from '../sim/cards';
import { handTricks, hasBower } from '../sim/evaluate';
import { partnerOf, teamOf, type Action, type Decision, type SeatView } from '../sim/hand';
import { expertPlayer, guessDeals } from '../sim/solver';
import { BID_POINTS, STEADY, TUNED, bestTrump, facingDefeat, sideLosers } from '../sim/strategy';
import { announce, isBulletproof, say } from '../sim/talk';
import {
  BID_WORDS, NUMBER_WORDS, SUIT_WORD, SUIT_WORDS, TRICKS_NEEDED, TRUMP_WORDS, aBid, cardWords, list, plural, sentence,
} from './words';

export interface Hint { action: Action; text: string }

/** Deals sampled per card choice: plenty for good advice, and still instant. */
const WORLDS = 60;

export function hint(d: Decision, view: SeatView, scores: readonly [number, number], rng: Rng = Math.random): Hint {
  if (d.kind === 'card') {
    const card = bestCard(view, rng);
    return { action: { kind: 'card', card }, text: cardReason(card, d.cards, view) };
  }
  const action = decide(d, view, { strategy: TUNED, personality: STEADY }, scores, rng, {});
  return { action, text: reason(action, d, view, scores) };
}

/**
 * Leading for the bidder with no sure winner while trumps are out. The solver sees every hand face up, so
 * it undervalues luring a trump out and spends short trumps too freely. By trumps held: with three or more,
 * lead the best to draw the one above it; with one or two, keep them. Null: leave it to the solver, as
 * when there aren't enough tricks to spare.
 */
export function leadWithoutWinner(view: SeatView): 'trump' | 'side' | null {
  const trump = view.trump!;
  if (view.seat !== view.bidder || view.trick.length > 0 || trump === NO_TRUMP) return null;
  const pv = playViewOf(view);
  const suit = (c: Card) => SUIT_OF[trump][c];
  const isTop = (card: Card) => pv.seen.every((seen, c) => seen === 1 || suit(c) !== suit(card) || POWER[trump][c] < POWER[trump][card]);
  const trumps = pv.hand.filter(c => suit(c) === trump);
  if (trumps.length === 0 || trumps.length === pv.hand.length || pv.hand.some(isTop)) return null;
  if (pv.voids[1][trump] && pv.voids[2][trump]) return null;
  const spare = 6 - TRICKS_NEEDED[view.level] - pv.tricksWon[1] - pv.tricksWon[2];
  if (trumps.length >= 3) return spare >= 1 ? 'trump' : null;
  return spare >= 2 ? 'side' : null;
}

/** The solver's pick. Equal choices go to the rule-of-thumb play, then to the lower card. */
function bestCard(view: SeatView, rng: Rng): Card {
  const pv = playViewOf(view);
  const usual = heuristicPlayer(pv);
  const lead = leadWithoutWinner(view);
  if (lead === 'trump') {
    return pv.hand.filter(c => SUIT_OF[pv.trump][c] === pv.trump).reduce((a, b) => (POWER[pv.trump][b] > POWER[pv.trump][a] ? b : a));
  }
  if (lead === 'side') return usual; // this short of trumps, the rule of thumb leads the likeliest side card
  const rest = pv.hand.filter(c => c !== usual).sort((a, b) => trickValue(a, -1, pv.trump) - trickValue(b, -1, pv.trump)
    || POWER[pv.trump][a] - POWER[pv.trump][b]);
  return expertPlayer(WORLDS, rng)({ ...pv, hand: [usual, ...rest] });
}

/** The defenders' tricks that would win them the game although we make this bid, in words; null if none would. */
function stillLose(bid: number, us: number, them: number): string | null {
  for (let n = 1; n <= 6 - TRICKS_NEEDED[bid]; n++) {
    if (wins(them + n, us + BID_POINTS[bid])) return n === 1 ? 'one trick' : `taking ${plural(n, 'trick')}`;
  }
  return null;
}

/** "about 4 or 5 tricks": never more precise than the estimate deserves. */
function about(value: number): string {
  const v = Math.max(0, Math.min(6, value));
  const low = Math.floor(v);
  const part = v - low;
  if (part < 0.3) return `about ${plural(low, 'trick')}`;
  if (part > 0.7) return `about ${plural(low + 1, 'trick')}`;
  return `${NUMBER_WORDS[low]} or ${NUMBER_WORDS[low + 1]} tricks`;
}

const wins = (a: number, b: number): boolean => a >= 42 && a > b;

function reason(action: Action, d: Decision, view: SeatView, scores: readonly [number, number]): string {
  const us = scores[teamOf(view.seat)];
  const them = scores[1 - teamOf(view.seat)];
  const { hand, level } = view;
  const trump = view.trump ?? NO_TRUMP;

  switch (action.kind) {
    case 'bid': {
      const call = bestTrump(hand, TUNED, STEADY, () => 0.5, facingDefeat({ us, them }));
      const value = handTricks(hand, call.trump, false);
      const worth = about(value);
      const thin = call.trump !== NO_TRUMP && bySuit(hand, call.trump)[call.trump].length <= 2;
      const calling = TRUMP_WORDS[call.trump];
      if (action.level === null) {
        if (level >= 0 && view.bidder === partnerOf(view.seat) && wins(us + BID_POINTS[level], them)) {
          return 'Pass. Your partner\'s bid already wins the game if they make it.';
        }
        if (level === 4) return 'Pass. Nothing beats a double moon.';
        const beaten = level < 0 && value >= TRICKS_NEEDED[0] - 0.5 && stillLose(0, us, them);
        if (beaten) {
          return `Pass. Your best call is ${calling}, good for ${worth} with your partner's card. That might make a 4, but with them at ${them}, ${beaten} wins them the game anyway, and this isn't a hand to take ${wins(them + 1, us + 5) ? 'every trick' : 'five'}.${bowerless(hand, call.trump)}`;
        }
        return `Pass. Your best call is ${calling}, good for ${worth} with your partner's card. ${
          value <= TRICKS_NEEDED[level + 1] - 0.5 ? 'That isn\'t enough for'
            : thin ? 'With so few trumps, that\'s too risky for' : 'That\'s just short of'} ${aBid(level + 1)}.${bowerless(hand, call.trump)}`;
      }
      if (action.level >= 3) {
        const safer = level < 1 && value >= TUNED.bid[1] - 0.2 && stillLose(1, us, them);
        return `Bid ${aBid(action.level)}. With ${calling}, this hand has ${sideLosers(hand, call.trump) >= 2 && call.trump !== NO_TRUMP ? 'some' : 'a real'} chance to take every trick.${
          safer ? ` A 5 is safer, but with them at ${them}, ${safer} wins them the game even if you make it.` : ''}`;
      }
      const spare = value - (call.trump === NO_TRUMP ? TUNED.bidNoTrump : TUNED.bid)[action.level];
      const theirs = level >= 0 && view.bidder !== partnerOf(view.seat) && wins(them + BID_POINTS[level], us);
      const danger = stillLose(action.level, us, them);
      const why = theirs && value < TRICKS_NEEDED[action.level] - 0.75
        ? ` You'll probably go set, but their ${BID_WORDS[level]} would win them the game.`
        : spare >= 0.2 || action.level > 1 ? ''
        : wins(them + (level >= 0 ? BID_POINTS[level] : 4), us)
          ? ' It\'s risky, but letting them have the bid could lose the game.'
          : ` It's a close call: a bid like this goes set ${spare < -0.15 ? 'at least one time in three' : 'about one time in four'}, so ${
            action.level === 1 && level < 0 && value >= TUNED.bid[0] + 0.2 ? 'a 4' : 'a pass'} is reasonable too.`;
      return `Bid ${BID_WORDS[action.level]}. With ${calling}, your hand is good for ${worth}, counting the card your partner will pass you.${why}${
        danger ? ` Careful: with them at ${them}, ${danger} wins them the game even if you make your bid.` : ''}${bowerless(hand, call.trump)}`;
    }
    case 'trump': {
      const value = about(handTricks(hand, action.trump, false));
      if (action.trump === NO_TRUMP) return `Call no trump. ${noTrumpReason(hand)} That's good for ${value} with your partner's card.${bowerless(hand, NO_TRUMP)}`;
      const held = hand.filter(c => SUIT_OF[action.trump][c] === action.trump);
      const bowers = held.filter(c => POWER[action.trump][c] > ACE).map(c => (POWER[action.trump][c] === 8 ? 'right' : 'left'));
      const including = bowers.length ? `, including the ${list(bowers)} bower${bowers.length > 1 ? 's' : ''}` : '';
      const clubs = action.trump === 0 ? ' The other team can\'t fold against clubs.' : '';
      return `Call ${TRUMP_WORDS[action.trump]}. You'd have ${plural(held.length, 'trump')}${including}. That's good for ${value} with your partner's card.${clubs}`
        + (bowers.length ? '' : view.pepper ? ' You wouldn\'t bid on a suit with no bower, but this time you have to call something.'
          : ' Calling a suit with no bower is a gamble, but they\'re close to winning.');
    }
    case 'pass': {
      const power = POWER[trump][action.card];
      const isTrump = SUIT_OF[trump][action.card] === trump;
      const why = isTrump
        ? `${hand.filter(c => SUIT_OF[trump][c] === trump).length > 1 ? 'It\'s your best trump. ' : ''}${power >= ACE ? 'A top trump helps your partner more than anything else.' : 'Always pass a trump if you have one, even a low one: it\'s the surest help for making the bid.'}`
        : power === ACE ? `${trump === NO_TRUMP ? 'An' : 'You have no trumps, so an'} ace is the best help you have.` : `You have no ${trump === NO_TRUMP ? '' : 'trumps or '}aces, so give your highest card.`;
      return `Pass the ${cardWords(action.card, trump)}. ${why}`;
    }
    case 'discard': {
      const suit = SUIT_OF[trump][action.card];
      const alone = hand.filter(c => SUIT_OF[trump][c] === suit).length === 1;
      const why = suit === trump ? 'It\'s your weakest card.'
        : alone && trump !== NO_TRUMP ? `It's your only card in ${SUIT_WORDS[suit]}, so afterwards you can trump that suit.`
          : 'It\'s a low card from a short suit, so you\'ll miss it least.';
      return `Give up the ${cardWords(action.card, trump)}. ${why}`;
    }
    case 'talk':
      if (level === 4 && isBulletproof(hand, trump)) return 'Say "Sayonara!" They can\'t win every trick against this hand, so the double moon will fail.';
      return talkReason(hand, trump, say(action.talk, trump));
    case 'defend': {
      const foldLoses = wins(them + BID_POINTS[level], us);
      const sure = view.talk.reduce((n, t) => n + t.talk.on, 0);
      if (action.choice === 'play') {
        if (sure > 0) return `Play. Between you, you have ${NUMBER_WORDS[sure]} on, which is a sure stop in trump. Always stay on one of those.`;
        if (level <= 2 && wins(us + 1, them + BID_POINTS[level])) return 'Play. One trick is all you need to win the game.';
        if (foldLoses) return 'Play. Folding would give them the points they need to win the game.';
        return 'Play. Between you, you have enough stops to expect a trick, and maybe to set them.';
      }
      if (action.choice === 'ask') {
        return `Ask for ${NUMBER_WORDS[action.tricks ?? 1]}. ${shortOfStops(view) || 'You have some help between you, but not enough to rely on.'} Free tricks are points without the risk.`;
      }
      return `Fold. ${shortOfStops(view) || 'You don\'t have enough stops between you.'} If you play and take no tricks, you lose ${BID_POINTS[level]}.`;
    }
    case 'grant': {
      const asked = d.kind === 'grant' ? d.tricks : 1;
      const value = handTricks(hand, trump, true);
      const holds = about(value);
      if (action.yes) {
        if (wins(us + BID_POINTS[level], them + asked)) return 'Agree. The points from your bid win you the game.';
        return `Agree. Your hand is good for ${holds}, and you need ${NUMBER_WORDS[TRICKS_NEEDED[level]]}. This way your ${BID_POINTS[level]} points are certain.`;
      }
      if (wins(them + asked, us + BID_POINTS[level])) return 'Refuse. Those points would win them the game.';
      return `Refuse. Your hand is good for ${holds}, ${value >= TRICKS_NEEDED[level] - 0.25
        ? 'so you can expect to make the bid without giving anything away' : 'which gives you a fair chance of making it, so don\'t give points away'}.`;
    }
    case 'refused': {
      if (action.choice === 'ask') return 'Ask for one. They wouldn\'t give two, but one is cheaper, and asking costs you nothing.';
      if (action.choice === 'fold') return 'Fold. You were hoping for a free trick, but you don\'t have enough stops to risk playing.';
      if (heardStops(view) < TUNED.stayRefused[level]) return 'Play. Folding would give them the points they need to win the game.';
      return 'Play. You have enough stops between you to expect a trick.';
    }
    default: return '';
  }
}

/** Why two or more stops still aren't enough to stay on, when it isn't just the number. Otherwise empty. */
function shortOfStops(view: SeatView): string {
  const talks = view.talk.map(t => t.talk);
  if (talks.reduce((n, t) => n + t.off + t.longOff, 0) < 2) return '';
  if (view.trump === NO_TRUMP) {
    const kings = bySuit(view.hand, NO_TRUMP).filter(s => s[0] === KING && s.length === 2).length;
    if (kings > 1) return 'Each of your kings needs its guard, and you can\'t keep them all while the bidder runs a suit.';
    return kings === 1 ? 'A guarded king isn\'t as good a stop as an ace: you have to keep its guard, and the ace can still beat it.' : '';
  }
  return talks.every(t => t.on + t.longOn === 0) ? 'You have stops in the side suits but none in trump, and the bidder can trump those.' : '';
}

/** Why the longest suit isn't the call: a learner sees four hearts and wonders. Empty when it doesn't apply. */
function bowerless(hand: Card[], calling: number): string {
  const suit = [0, 1, 2, 3].find(t => bySuit(hand, t)[t].length >= 4 && !hasBower(hand, t));
  if (suit === undefined || calling === suit) return '';
  return ` You have a lot of ${SUIT_WORDS[suit]}, but neither bower, and the other team probably has one or both.`;
}

function noTrumpReason(hand: Card[]): string {
  const aces = bySuit(hand, NO_TRUMP).filter(s => s[0] === ACE);
  const long = Math.max(0, ...aces.map(s => s.length));
  if (long >= 3) return 'The bowers are just jacks, and once your ace is played, the other cards in that long suit can win too.';
  if (aces.length > 1) return `You have ${NUMBER_WORDS[aces.length]} aces, and nobody can trump them.`;
  return aces.length ? 'Your ace can\'t be trumped, and the bowers are just jacks.' : 'No suit is strong enough to be trump.';
}

/** "guarded" is one card under it; from three cards on, players count the suit: "three deep". */
const depth = (cards: number): string => (
  cards === 1 ? 'alone' : cards === 2 ? 'guarded' : `${NUMBER_WORDS[cards]} deep`);

function talkReason(hand: Card[], trump: number, words: string): string {
  const parts: string[] = [];
  bySuit(hand, trump).forEach((powers, suit) => {
    if (powers.length === 0) return;
    const cards = hand.filter(c => SUIT_OF[trump][c] === suit).sort((a, b) => POWER[trump][b] - POWER[trump][a]);
    const t = announce(cards, trump);
    const said = say(t, trump);
    if (said === 'Nothing.') return;
    const held = t.on === 2 ? 'both bowers'
      : `the ${cardWords(cards[0], trump)}${powers[0] > LEFT ? '' : `, ${depth(cards.length)},`}`; // the right needs no guard
    parts.push(`${held} is ${said.slice(0, -1).toLowerCase()}`.replace('both bowers is', 'both bowers are'));
  });
  if (parts.length === 0) return 'Say "nothing." You don\'t have a card or suit likely to stop them.';
  return `Say "${words.slice(0, -1).toLowerCase()}." ${sentence(list(parts))}.`;
}

function cardReason(card: Card, legal: Card[], view: SeatView): string {
  const trump = view.trump!;
  const pv = playViewOf(view);
  const name = cardWords(card, trump);
  const suit = SUIT_OF[trump][card];
  const isTrump = suit === trump;
  /** Nothing still unseen beats it in its own suit. */
  const isTop = pv.seen.every((seen, c) => seen === 1 || SUIT_OF[trump][c] !== suit || POWER[trump][c] < POWER[trump][card]);
  const trumpsOut = trump !== NO_TRUMP && pv.seen.some((seen, c) => seen === 0 && SUIT_OF[trump][c] === trump);
  const play = `Play the ${name}.`;
  const triedOut = 'It took the most tricks when I tried out the ways the hidden cards could fall.';

  if (view.trick.length === 0) {
    // Running trumps after they're drawn: the point is what the defenders have to throw away.
    const drawn = !trumpsOut || (pv.voids[1][trump] && pv.voids[2][trump]);
    const loser = pv.hand.some(c => SUIT_OF[trump][c] !== trump
      && pv.seen.some((seen, x) => seen === 0 && SUIT_OF[trump][x] === SUIT_OF[trump][c] && POWER[trump][x] > POWER[trump][c]));
    if (isTrump && trump !== NO_TRUMP && pv.me === 0 && drawn && loser) {
      return `${play} The defenders are out of trump, so it can't lose. They have to throw cards away, and may let go of one that beats your side cards.`;
    }
    if (isTrump && isTop) {
      return `${play} Nobody can beat it${pv.me === 0 && trumpsOut ? ', and it pulls trumps out of the other hands' : ''}.`;
    }
    if (isTop) return `${play} It's the highest ${SUIT_WORD[suit]} left${trumpsOut ? ', so only a trump can beat it' : ', and nobody can trump it'}.`;
    const rivals = pv.me === 0 ? [1, 2] : [0];
    if (rivals.every(p => pv.voids[p][suit] && (isTrump || trump === NO_TRUMP || pv.voids[p][trump]))) {
      return `${play} ${pv.me === 0 ? 'Both defenders have' : 'The bidder has'} run out of ${SUIT_WORDS[suit]}${
        isTrump || trump === NO_TRUMP ? '' : ' and trumps'}, so they can't beat it.`;
    }
    const lead = leadWithoutWinner(view);
    const trumps = pv.hand.filter(c => SUIT_OF[trump][c] === trump).length;
    if (lead === 'trump') {
      const above = [...pv.seen].flatMap((seen, c) => (seen === 0 && SUIT_OF[trump][c] === trump && POWER[trump][c] > POWER[trump][card] ? [c] : []));
      const one = above.length === 1;
      return `${play} ${one ? `Only the ${cardWords(above[0], trump)} can beat it` : 'Higher trumps are still out'}. Try to lure ${
        one ? 'it' : 'them'} out now, while you still have ${plural(trumps - 1, 'trump')} left to get the lead back with.`;
    }
    if (lead === 'side') {
      return `${play} You have no sure winner, and this is your best chance outside trump. Save your ${trumps > 1 ? 'trumps' : 'last trump'} to get the lead back.`;
    }
    if (isTrump && pv.me === 0 && trumpsOut) {
      const higher = pv.hand.filter(c => SUIT_OF[trump][c] === trump && POWER[trump][c] > POWER[trump][card]).sort((a, b) => POWER[trump][b] - POWER[trump][a]);
      if (higher.length > 0) return `${play} It may lure out a higher trump while you hold on to the ${cardWords(higher[0], trump)}.`;
    }
    return `${play} ${triedOut}`;
  }

  const led = SUIT_OF[trump][view.trick[0].card];
  if (legal.length === 1) {
    if (suit !== led) return `${play} It's your last card.`;
    const isLeft = isTrump && POWER[trump][card] === LEFT;
    return `${play} ${isLeft ? `The left bower counts as a ${SUIT_WORD[suit]}, and it's` : 'It\'s'} your only ${SUIT_WORD[suit]}, so you have to.`;
  }
  const value = (c: Card) => trickValue(c, led, trump);
  const best = view.trick.reduce((a, b) => (value(b.card) > value(a.card) ? b : a));
  const last = view.trick.length === 2;
  const partnerAhead = pv.me !== 0 && best.seat !== view.bidder;
  const canWin = legal.some(c => value(c) > value(best.card));
  const wouldWin = value(card) > value(best.card);

  if (wouldWin && last) {
    const cheapest = legal.every(c => value(c) <= value(best.card) || value(c) >= value(card));
    return `${play} It wins the trick${cheapest && legal.filter(c => value(c) > value(best.card)).length > 1 ? ', and saves your higher card for later' : ''}.`;
  }
  if (wouldWin && isTop && (isTrump || !trumpsOut)) return `${play} Nobody left can beat it, so it wins the trick.`;
  if (wouldWin) return `${play} It beats what's on the table, so the last player needs something better.`;
  if (partnerAhead && last) return `${play} Your partner already has this trick, so keep your better cards.`;
  if (!canWin && !isTrump) {
    const guarded = pv.hand.find(c => {
      const s = SUIT_OF[trump][c];
      return s !== suit && s !== trump && POWER[trump][c] === KING && pv.hand.filter(x => SUIT_OF[trump][x] === s).length === 2
        && legal.includes(c) && pv.seen.some((seen, x) => seen === 0 && SUIT_OF[trump][x] === s && POWER[trump][x] === ACE);
    });
    if (guarded !== undefined) return `${play} You can't win this trick, and this keeps your ${cardWords(guarded, trump)} guarded.`;
  }
  if (!canWin) return `${play} You can't win this trick, so let go of a card you'll miss least.`;
  if (!wouldWin && !partnerAhead && !last && pv.me !== 0) {
    // Holding back a winner and counting on partner: say what that rests on, and that it's a gamble.
    const keeps = legal.filter(c => value(c) > value(best.card)).reduce((a, b) => (value(b) > value(a) ? b : a));
    const partner = pv.me === 1 ? 2 : 1;
    const rng = seededRng(1);
    const deals = guessDeals(pv, 600, rng);
    const all = deals.reduce((n, g) => n + g.odds, 0);
    const covers = deals.reduce((n, g) => n + (legalPlays(g.hands[partner], led, trump).some(c => value(c) > value(best.card)) ? g.odds : 0), 0) / all;
    return `${play} It's a gamble that saves your ${cardWords(keeps, trump)}: your partner plays next, and going by the cards you haven't seen, can win this trick about ${
      Math.round(covers * 10)} times in 10. If they can't, the bidder takes it. Playing your ${cardWords(keeps, trump)} is the safer choice.`;
  }
  return `${play} ${triedOut}`;
}
