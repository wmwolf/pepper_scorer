import { describe, expect, it } from 'vitest';
import { GameManager } from '@/lib/gameState';
import { historyHtml, scoreRowsHtml, teamHeading } from '@/lib/scoreLog';

const game = (hands: string[], players = ['Ann', 'Bo', 'Cy', 'Di'], teams = ['A team', 'B team']) =>
  GameManager.fromJSON(JSON.stringify({ players, teams, hands }));
/** Each row's cells as text. */
const cells = (html: string) => html.split('<tr').slice(1)
  .map(row => [...row.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(m => m[1]));

describe('the score table', () => {
  const g = game(['11PCP2', '22PHP3', '30', '445SP0', '1']);

  it('shows each hand with the running score', () => {
    expect(cells(scoreRowsHtml(g))).toEqual([
      ['1', 'Ann', 'Ann 4 ♣\uFE0E', '4', '2'],
      ['2', 'Bo', 'Bo 4 ♥️', '7', '-2'],
      ['3', 'Cy', 'Pass', '7', '-2'],
      ['4', 'Di', 'Di 5 ♠\uFE0E', '2', '3'],
      ['5', 'Ann', '', '', ''],
    ]);
  });

  it('can put the newest hand, or the other team, first', () => {
    const rows = cells(scoreRowsHtml(g));
    expect(cells(scoreRowsHtml(g, { newestFirst: true }))).toEqual([...rows].reverse());
    expect(cells(scoreRowsHtml(g, { first: 1 }))[3].slice(3)).toEqual(['3', '2']);
  });

  it('marks the team that went set', () => {
    const rows = scoreRowsHtml(g).split('<tr').slice(1);
    expect(rows[1]).toMatch(/bg-yellow-50[\s\S]*text-red-600 font-medium">-2</);
    expect(rows[3]).toMatch(/bg-red-50[\s\S]*text-red-600 font-medium">2</);
  });

  it('escapes names, and heads columns with a team name or its players', () => {
    const odd = game(['1'], ['<b>', 'Bo Long', 'Cy', 'Di'], ["<b> & Cy's Team", 'Aces']);
    expect(scoreRowsHtml(odd)).not.toContain('<b>');
    expect(historyHtml({ heads: ['<b>', 'x'] })).not.toContain('<b>');
    expect(teamHeading(odd.state, 0).label).toBe('<b>\u00A0& Cy');
    expect(teamHeading(odd.state, 1).label).toBe('Aces');
  });
});
