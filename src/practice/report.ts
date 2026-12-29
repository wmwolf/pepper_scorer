// "This looks wrong": the hand as text to paste into a message, for tracking down odd bot plays and hints.
// A stopgap while the bots settle down. To remove it: this file, and what mentions `report` in app.ts and render.ts
// (the "..." menu, `moreHtml`, holds nothing else so far).

import { encodeHand } from './history';
import { handNumber, type Session } from './session';
import { describePlayer } from './table';

/**
 * Safe to read mid-hand: other people's cards appear only inside the code. The hand before comes along too,
 * because it's easy to notice something a moment too late.
 */
export function reportText(s: Session): string {
  const { players, teams } = s.game.state;
  const seats = players.map((name, i) => `${i + 1} ${name}${s.bots[i] ? ` (${describePlayer(s.bots[i])}${s.bots[i].style === 'wildcard' ? `, ${s.moods[i]} this hand` : ''})` : ''}`);
  const lines = ['What looked wrong: ', '', `Pepper practice, hand ${handNumber(s)}`, `Seats: ${seats.join(', ')}`];
  if (s.log) {
    lines.push(`Score before the hand: ${teams[0]} ${s.log.scores[0]}, ${teams[1]} ${s.log.scores[1]}`);
    for (const h of s.log.hints.slice(-3)) lines.push(`Hint at move ${h.at + 1}: ${h.text}`);
    lines.push(`Code: ${encodeHand(s.log, s.me)}`);
  }
  if (s.before) lines.push(`Hand before: ${encodeHand(s.before, s.me)}`);
  return lines.join('\n');
}
