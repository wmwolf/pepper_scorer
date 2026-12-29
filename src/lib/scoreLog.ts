// The "Game History" card: one row per hand with the running score. The scorer and practice mode share it.

import { shortNames } from './displayNames';
import { calculateScore, isHandComplete, type GameManager } from './gameState';
import { escapeHtml as esc } from './html';

/** Whether the newest hand comes first. One setting for the scorer and practice. */
export const NEWEST_FIRST_KEY = 'reverseHistory';

export function bidToString(bid: string): string {
  return ({ P: '4', M: '🌙', D: '🌙🌙' } as Record<string, string>)[bid] ?? bid;
}

// Clubs and spades use the text glyph (U+FE0E), not the emoji: the emoji is always black, so it
// disappears in dark mode.
export function trumpToString(trump: string): string {
  return ({ C: '♣\uFE0E', D: '♦️', S: '♠\uFE0E', H: '♥️', N: '∅' } as Record<string, string>)[trump] ?? trump;
}

/** The color of a team's score: in the hole, close to winning, or one bid away. */
export const scoreColor = (score: number): string => (
  score < 0 ? 'text-red-600' : score >= 40 ? 'text-orange-500' : score >= 28 ? 'text-blue-600' : 'text-gray-800');

type Table = Pick<GameManager['state'], 'players' | 'teams'>;

/**
 * A team's column heading: its own name if it has one, else its two members' short names. It may break
 * after the "&". `team` 0 is seats 1 and 3.
 */
export function teamHeading({ players, teams }: Table, team: number): { label: string; full: string } {
  const full = teams[team] || `Team ${team + 1}`;
  if (teams[team] && teams[team] !== `${players[team] || ''} & ${players[team + 2] || ''}'s Team`) return { label: full.replace(/ & /g, '\u00A0& '), full };
  const labels = shortNames(players);
  return { label: [labels[team], labels[team + 2]].filter(Boolean).join('\u00A0& ') || full, full };
}

/**
 * The rows. `hands` is normally the game's own, but a caller can hold back a result it hasn't shown yet.
 * `first` is the team in the first score column.
 */
export function scoreRowsHtml(
  game: GameManager, { newestFirst = false, first = 0, hands = game.state.hands }: { newestFirst?: boolean; first?: number; hands?: string[] } = {},
): string {
  const { players } = game.state;
  // Short labels for the narrow Dealer and Bid cells; the full name is the tooltip.
  const labels = shortNames(players);
  const name = (seat: number) => labels[seat - 1] || players[seat - 1] || '';
  const total = [0, 0];
  const rows = hands.map((hand, i) => {
    const done = isHandComplete(hand);
    if (done) calculateScore(hand).forEach((points, team) => { total[team] += points; });
    const { type, setTeam } = done ? game.getHandClassification(i) : { type: 'incomplete', setTeam: undefined };
    const color = ({ 'pass': 'bg-green-50', 'forced-set': 'bg-yellow-50', 'unforced-set': 'bg-red-50' } as Record<string, string>)[type] ?? '';
    const dealer = parseInt(hand[0] || '1');
    // A throw-in is only two characters long.
    const bid = hand[1] === '0' ? 'Pass'
      : hand.length >= 4 ? `${name(parseInt(hand[1]))} ${bidToString(hand[2])} ${trumpToString(hand[3])}` : '';
    const score = (team: number) => `<td class="py-2 px-1 text-center tabular-nums ${setTeam === team ? 'text-red-600 font-medium' : ''}">${done ? total[team] : ''}</td>`;
    return `<tr class="${color}">
      <td class="py-2 text-center">${i + 1}</td>
      <td class="py-2 px-1.5 max-[380px]:px-1 sm:px-3 text-left truncate" style="max-width:6rem" title="${esc(players[dealer - 1] || '')}">${esc(name(dealer))}</td>
      <td class="py-2 px-1.5 max-[380px]:px-1 sm:px-3 text-left whitespace-nowrap">${esc(bid)}</td>
      ${score(first)}${score(1 - first)}
    </tr>`;
  });
  return (newestFirst ? rows.reverse() : rows).join('');
}

/** What goes in the card. The scorer fills in the rows later, by id; practice passes everything in. */
export function historyHtml({ newestFirst = false, rows = '', heads = ['Team 1', 'Team 2'], button = '' }: {
  newestFirst?: boolean; rows?: string; heads?: string[]; button?: string;
} = {}): string {
  const th = 'text-sm max-[380px]:text-xs font-medium text-gray-500';
  const team = (i: number) => `<th class="px-1 align-bottom text-center ${th}"><span id="log-team${i + 1}" title="${esc(heads[i])}"
    class="mx-auto w-min sm:w-auto max-w-[5rem] sm:max-w-[7rem] line-clamp-2">${esc(heads[i])}</span></th>`;
  return `<div class="flex justify-between items-center mb-4">
      <h3 class="text-lg font-medium text-gray-900">Game History</h3>
      <button type="button" id="reverse-history-button" ${button} title="Toggle chronological order"
        class="px-3 py-1 text-sm rounded-md bg-gray-100 text-gray-600 hover:bg-gray-200 flex items-center gap-1">
        <svg xmlns="http://www.w3.org/2000/svg" id="history-icon" class="h-4 w-4 transition-transform" ${newestFirst ? 'style="transform:rotate(180deg)"' : ''} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-11a1 1 0 10-2 0v3.586L7.707 9.293a1 1 0 00-1.414 1.414l3 3a1 1 0 001.414 0l3-3a1 1 0 00-1.414-1.414L11 10.586V7z" clip-rule="evenodd" />
        </svg>
        <span id="reverse-button-text">${newestFirst ? 'Newest First' : 'Oldest First'}</span>
      </button>
    </div>
    <div class="overflow-x-auto">
      <table class="min-w-full max-[380px]:text-sm divide-y divide-gray-200">
        <thead><tr>
          <th class="align-bottom text-center ${th}">Hand</th>
          <th class="align-bottom text-left px-1.5 max-[380px]:px-1 sm:px-3 ${th}">Dealer</th>
          <th class="align-bottom text-left px-1.5 max-[380px]:px-1 sm:px-3 ${th}">Bid</th>
          ${team(0)}${team(1)}
        </tr></thead>
        <tbody id="score-log" class="divide-y divide-gray-200">${rows}</tbody>
      </table>
    </div>`;
}
