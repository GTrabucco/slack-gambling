import { describe, expect, test } from 'vitest';
import { orderGameEntries } from './gameOrder';

// Sunday 4:30 PM ET: Thursday and the 1 PM games are done, 4:25s are live,
// SNF and MNF are still open.
const NOW = new Date('2026-12-20T21:30:00Z');
const gameStarted = (t) => NOW > new Date(t);
const finals = new Set(['thu', 'early1', 'early2']);
const isFinal = (g) => finals.has(g.gameId);

const games = [
  { gameId: 'mnf', commence_time: '2026-12-22T01:15:00Z' },
  { gameId: 'early2', commence_time: '2026-12-20T18:00:00Z' },
  { gameId: 'thu', commence_time: '2026-12-18T01:15:00Z' },
  { gameId: 'late1', commence_time: '2026-12-20T21:25:00Z' },
  { gameId: 'snf', commence_time: '2026-12-21T01:20:00Z' },
  { gameId: 'early1', commence_time: '2026-12-20T18:00:00Z' },
  { gameId: 'late2', commence_time: '2026-12-20T21:25:00Z' },
];

const ids = (entries) => entries.map(e => (e.isGotw ? `gotw:${e.game.gameId}` : e.game.gameId));

describe('orderGameEntries', () => {
  test('open games lead; your live and final games follow; other finals collapse', () => {
    const { visible, collapsed } = orderGameEntries({
      games, gotwGameId: 'mnf', pickedGameIds: new Set(['late2', 'early2']), gameStarted, isFinal,
    });
    expect(ids(visible)).toEqual(['gotw:mnf', 'snf', 'mnf', 'late2', 'late1', 'early2']);
    expect(ids(collapsed)).toEqual(['thu', 'early1']);
  });

  test('a started GOTW moves below the open games', () => {
    const { visible } = orderGameEntries({
      games, gotwGameId: 'late1', pickedGameIds: new Set(), gameStarted, isFinal,
    });
    expect(ids(visible)).toEqual(['snf', 'mnf', 'gotw:late1', 'late1', 'late2']);
  });

  test('handles an empty slate', () => {
    expect(orderGameEntries({ games: [], gameStarted, isFinal })).toEqual({ visible: [], collapsed: [] });
  });
});
