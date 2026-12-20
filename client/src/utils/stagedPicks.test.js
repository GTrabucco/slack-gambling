import { afterEach, describe, expect, test } from 'vitest';
import { clearStagedPicks, loadStagedPicks, mergeStagedPicks, saveStagedPicks } from './stagedPicks';

const NOW = new Date('2026-12-20T17:00:00Z');
const gameStarted = (t) => NOW > new Date(t);

const games = [
  { gameId: 'early', commence_time: '2026-12-20T13:00:00Z' }, // started
  { gameId: 'late', commence_time: '2026-12-20T21:25:00Z' },  // open
  { gameId: 'snf', commence_time: '2026-12-21T01:20:00Z' },   // open
];

const pick = (type, gameId, text = `${type}-${gameId}`) => ({ type, gameId, text });

afterEach(() => localStorage.clear());

describe('staged pick storage', () => {
  test('round-trips per user', () => {
    saveStagedPicks('a@x.com', [pick('dog', 'late')]);
    expect(loadStagedPicks('a@x.com')).toEqual([pick('dog', 'late')]);
    expect(loadStagedPicks('b@x.com')).toBeNull();
    clearStagedPicks('a@x.com');
    expect(loadStagedPicks('a@x.com')).toBeNull();
  });

  test('expires after a week', () => {
    saveStagedPicks('a@x.com', [pick('dog', 'late')]);
    expect(loadStagedPicks('a@x.com', Date.now() + 8 * 24 * 60 * 60 * 1000)).toBeNull();
  });

  test('ignores corrupt data', () => {
    localStorage.setItem('sg:stagedPicks:a@x.com', '{nope');
    expect(loadStagedPicks('a@x.com')).toBeNull();
  });
});

describe('mergeStagedPicks', () => {
  test('restores staged changes in open games', () => {
    const saved = [pick('favorite', 'late')];
    const stored = [pick('favorite', 'snf'), pick('under', 'late')];
    expect(mergeStagedPicks({ stored, saved, games, gameStarted })).toEqual(stored);
  });

  test('restores a staged removal', () => {
    const saved = [pick('favorite', 'late'), pick('dog', 'snf')];
    const stored = [pick('favorite', 'late')];
    expect(mergeStagedPicks({ stored, saved, games, gameStarted })).toEqual(stored);
  });

  test('keeps a saved pick whose game has kicked off', () => {
    const saved = [pick('dog', 'early')];
    const stored = [pick('dog', 'late'), pick('over', 'snf')];
    expect(mergeStagedPicks({ stored, saved, games, gameStarted })).toEqual([pick('dog', 'early'), pick('over', 'snf')]);
  });

  test('drops a staged pick in a game that has kicked off', () => {
    const saved = [];
    const stored = [pick('dog', 'early'), pick('over', 'snf')];
    expect(mergeStagedPicks({ stored, saved, games, gameStarted })).toEqual([pick('over', 'snf')]);
  });

  test('discards picks from another week', () => {
    const stored = [pick('dog', 'last-week-game')];
    expect(mergeStagedPicks({ stored, saved: [], games, gameStarted })).toBeNull();
  });

  test('returns null when nothing differs from what is saved', () => {
    const saved = [pick('dog', 'late')];
    expect(mergeStagedPicks({ stored: [pick('dog', 'late')], saved, games, gameStarted })).toBeNull();
  });
});
