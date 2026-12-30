// The end of a practice game: the scorer's celebration with everyone's numbers and who the bots were, or a
// gloomier one after a loss. Loaded only when a game ends. Everything here is public by then.

import { generateAwardCardHTML } from '../lib/awardCard';
import { rngFromHands } from '../lib/awardRng';
import { isHandComplete } from '../lib/gameState';
import { selectGameAwards } from '../lib/pepper-awards';
import { generateStatisticsHTML, trackAwardData } from '../lib/statistics-util';
import { pizzaHtml } from '../lib/support';
import { partnerOf, seatAfter, teamOf } from '../sim/hand';
import { btn, esc } from './render';
import type { Session } from './session';
import { traitsOf } from './table';
import { sentence } from './words';

const signed = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

/** What to say to the losers. */
export function consolation(us: number, them: number): string {
  if (us < 0) return 'Below zero. Best not to talk about it.';
  if (them - us <= 5) return 'So close. One hand would have done it.';
  return them - us >= 30 ? 'That one got away early.' : 'Better luck next time.';
}

/** After about one win in four. It goes by the hands, so opening the summary again doesn't change it. */
export const asksForPizza = (hands: string[], won: boolean): boolean => won && rngFromHands(['pizza', ...hands])() < 0.25;

export function finaleHtml(s: Session): string {
  const { players, teams } = s.game.state;
  const hands = s.game.state.hands.filter(isHandComplete);
  const scores = s.game.getScores();
  const winner = s.game.getWinner()!;
  const mine = teamOf(s.me);
  const won = winner === mine;
  const data = trackAwardData(hands, players, teams, scores, winner);
  const awards = selectGameAwards(data, rngFromHands(hands));

  const score = (team: number) => `<div class="min-w-0 space-y-2 ${team === winner && won ? 'text-yellow-300' : 'text-white'}">
      <h3 class="text-xl font-semibold">${esc(teams[team])}</h3><p class="text-5xl font-bold">${scores[team]}</p></div>`;
  const row = (seat: number) => {
    const name = players[seat - 1];
    const p = data.playerStats[name];
    const bot = s.bots[seat - 1];
    return `<tr><th scope="row" class="font-semibold text-gray-900">${esc(name)}${
      bot ? `<span class="block text-sm font-normal text-gray-600">${sentence(traitsOf(bot))}</span>` : ''}</th>
      <td>${p.bidsWon}</td><td>${p.bidsSucceeded}</td><td>${signed(p.netPoints)}</td>${s.tricks ? `<td>${s.tricks[seat - 1]}</td>` : ''}</tr>`;
  };
  const title = `<span class="${won ? 'text-yellow-300' : 'text-slate-300'}">${esc(teams[winner])}</span> ${won ? 'win!' : 'win'}`;

  return `<div class="text-center">
    <div class="py-4" aria-hidden="true">${won ? '<span class="text-6xl animate-bounce inline-block">🏆</span>' : '<span class="pt-sad">🌧️<i>🌶️</i></span>'}</div>
    <h2 id="pt-end-title" class="text-4xl font-bold text-white mb-3">${title}</h2>
    ${won ? '' : `<p class="text-lg text-slate-300 mb-3">${consolation(scores[mine], scores[1 - mine])}</p>`}
    <div class="grid grid-cols-2 gap-6 rounded-lg p-5 mb-5" style="background: rgb(255 255 255 / .1)">${score(mine)}${score(1 - mine)}</div>
    <div class="flex flex-wrap justify-center gap-2 mb-8">${btn('Play again', 'again')}${btn('Back to the table', 'close', '', 'plain')}${btn('Change the bots', 'setup', '', 'plain')}</div>
    ${awards.length ? `<h3 class="text-2xl font-semibold text-white mb-4">Game Awards</h3>
    <div class="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6 text-left">${awards.map(generateAwardCardHTML).join('')}</div>` : ''}
    ${asksForPizza(hands, won) ? `<div class="my-8">${pizzaHtml('Winner buys the pizza!')}</div>` : ''}
    <div class="text-left text-gray-800">
      <section class="bg-white rounded-lg shadow-sm p-4 sm:p-6">
        <h3 class="text-xl font-semibold text-gray-900 mb-2">The Players</h3>
        <table class="pt-people"><thead><tr class="text-sm text-gray-600"><th scope="col">Player</th><th scope="col">Bids won</th><th scope="col">Bids made</th><th scope="col">Points</th>${s.tricks ? '<th scope="col">Tricks</th>' : ''}</tr></thead>
        <tbody>${[s.me, partnerOf(s.me), seatAfter(s.me, 1), seatAfter(s.me, 3)].map(row).join('')}</tbody></table>
        <p class="mt-3 text-sm text-gray-600">Points are what their team scored on the hands they bid.</p>
      </section>
      ${generateStatisticsHTML(hands, players, teams, scores, winner)}
    </div>
  </div>`;
}

/** Eight seconds of drizzle, in place of confetti. Stops early if `parent` is emptied. */
export function rain(parent: HTMLElement): void {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  canvas.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:1';
  parent.append(canvas);
  const drops = Array.from({ length: 110 }, () => ({
    x: Math.random() * canvas.width * 1.15, y: Math.random() * canvas.height, length: 10 + Math.random() * 16, speed: 0.45 + Math.random() * 0.4,
  }));
  const LASTS = 8000;
  const start = performance.now();
  let before = start;
  const step = (now: number) => {
    const t = now - start;
    if (t > LASTS || !canvas.isConnected) { canvas.remove(); return; }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = `rgb(147 197 253 / ${0.55 * Math.min(1, t / 800, (LASTS - t) / 2000)})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const d of drops) {
      d.y += d.speed * Math.min(50, now - before);
      if (d.y > canvas.height) { d.y = -d.length; d.x = Math.random() * canvas.width * 1.15; }
      const x = d.x - d.y * 0.12;
      ctx.moveTo(x, d.y);
      ctx.lineTo(x - d.length * 0.12, d.y + d.length);
    }
    ctx.stroke();
    before = now;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
