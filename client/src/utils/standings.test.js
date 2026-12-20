import { describe, expect, test } from 'vitest';
import { clvTrend, formatClv, formatPoints, ordinal, rankStandings, sortStandings } from './standings';

const row = (username, score, extra = {}) => ({ username, score, gotwWins: 0, zeroWeeks: 0, perfectWeeks: 0, winningWeeks: 0, ...extra });

describe('rankStandings', () => {
  test('true ties share a rank and are marked tied', () => {
    const r = rankStandings([row('a', 5), row('b', 3), row('c', 3), row('d', 1)], '2026');
    expect(r.map(x => x.rank)).toEqual([1, 2, 2, 4]);
    expect(r.map(x => x.tied)).toEqual([false, true, true, false]);
  });

  test('records which tiebreaker split equal points', () => {
    const r = rankStandings([row('a', 3, { gotwWins: 2 }), row('b', 3, { gotwWins: 1 })], '2026');
    expect(r.map(x => x.rank)).toEqual([1, 2]);
    expect(r[0].decidedBy).toEqual(['gotwWins']);
    expect(r[1].decidedBy).toEqual(['gotwWins']);
  });

  test('GOTW is not a tiebreaker before 2026', () => {
    const r = rankStandings([row('a', 3, { gotwWins: 2, zeroWeeks: 0 }), row('b', 3, { zeroWeeks: 1 })], '2025');
    expect(r[0].decidedBy).toEqual(['zeroWeeks']);
  });
});

describe('sortStandings', () => {
  const ranked = rankStandings([row('a', 5, { clvTotal: 1 }), row('b', 3, { clvTotal: null }), row('c', 1, { clvTotal: 4 })], '2026');
  test('sorts by a column with missing values last', () => {
    expect(sortStandings(ranked, 'clvTotal', 'desc').map(x => x.username)).toEqual(['c', 'a', 'b']);
  });
  test('points, lowest first', () => {
    expect(sortStandings(ranked, 'score', 'asc').map(x => x.username)).toEqual(['c', 'b', 'a']);
  });
  test('rank descending reverses', () => {
    expect(sortStandings(ranked, 'rank', 'desc').map(x => x.username)).toEqual(['c', 'b', 'a']);
  });
});

describe('formatting', () => {
  test('ordinal', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd']);
  });
  test('points and CLV', () => {
    expect(formatPoints(7)).toBe('+7');
    expect(formatPoints(-2)).toBe('-2');
    expect(formatPoints(0)).toBe('0');
    expect(formatClv(1.234, 1)).toBe('+1.2');
    expect(formatClv(0.001, 2)).toBe('0.00');
    expect(formatClv(null, 1)).toBe('–');
  });
  test('tiny CLV is neutral', () => {
    expect(clvTrend(0.01, 0.05)).toBe(null);
    expect(clvTrend(-0.3, 0.05)).toBe('down');
  });
});
