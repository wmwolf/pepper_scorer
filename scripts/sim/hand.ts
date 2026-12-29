// Replay a hand copied from practice mode's "This looks wrong", judging every player's choices.
//   npm run sim:hand -- PEP1.421.0,4....

import { cardName } from '../../src/sim/cards';
import { nextDecision, type Action } from '../../src/sim/hand';
import { decodeHand, replay } from '../../src/practice/history';
import { choices, judge } from '../../src/practice/review';
import { BID_WORDS, TRUMP_WORDS } from '../../src/practice/words';

const code = process.argv.slice(2).find(a => a.startsWith('PEP'));
if (!code) throw new Error('Usage: npm run sim:hand -- PEP1....');
const { me, log } = decodeHand(code);

function show(a: Action): string {
  switch (a.kind) {
    case 'bid': return a.level === null ? 'pass' : BID_WORDS[a.level];
    case 'trump': return TRUMP_WORDS[a.trump];
    case 'pass': case 'discard': case 'card': return cardName(a.card);
    case 'talk': return Object.entries(a.talk).map(([k, n]) => `${n} ${k}`).join(', ');
    case 'grant': return a.yes ? 'yes' : 'no';
    case 'defend': return a.choice === 'ask' ? `ask for ${a.tricks}` : a.choice;
    case 'refused': return a.choice;
  }
}

console.log(`Dealer ${log.dealer}${log.pepper ? ', pepper round' : ''}; seats 1 & 3 have ${log.scores[0]}, seats 2 & 4 have ${log.scores[1]}`);
log.dealt.forEach((hand, i) => console.log(`Seat ${i + 1}${i + 1 === me ? ' (the person)' : ''}: ${hand.slice().sort((a, b) => b - a).map(cardName).join(' ')}`));
const judged = new Set([1, 2, 3, 4].flatMap(seat => choices(log, seat)));
log.actions.forEach((action, at) => {
  const h = replay(log, at);
  const j = judged.has(at) ? judge(log, at) : null;
  const differs = j && j.verdict !== 'same'
    ? `   [${j.verdict}] hint: ${show(j.best)}${j.chance ? `, wins ${Math.round(100 * j.chance.best)}% against ${Math.round(100 * j.chance.mine)}%` : ''}. ${j.why}` : '';
  console.log(`${String(at + 1).padStart(2)}. seat ${nextDecision(h)!.seat} ${action.kind}: ${show(action)}${differs}`);
});
