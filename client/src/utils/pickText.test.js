import { describe, expect, test } from 'vitest';
import { formatPick, pickLogos, teamCode } from './pickText';

const base = { homeTeam: 'Buffalo Bills', awayTeam: 'New England Patriots' };

describe('formatPick', () => {
  test('totals', () => {
    const pick = { ...base, type: 'under', value: 44.5, text: 'Buffalo Bills New England Patriots Under 44.5' };
    expect(formatPick(pick)).toBe('Patriots @ Bills · Under 44.5');
    expect(formatPick(pick, { short: true })).toBe('NE @ BUF · Under 44.5');
  });
  test('home spread', () => {
    const pick = { ...base, type: 'favorite', value: -6, text: 'Buffalo Bills -6' };
    expect(formatPick(pick)).toBe('Bills -6 vs Patriots');
    expect(formatPick(pick, { short: true })).toBe('BUF -6 vs NE');
  });
  test('away spread', () => {
    const pick = { ...base, type: 'dog', value: 6, text: 'New England Patriots +6' };
    expect(formatPick(pick)).toBe('Patriots +6 @ Bills');
    expect(formatPick(pick, { short: true })).toBe('NE +6 @ BUF');
  });
  test('falls back to the stored text', () => {
    expect(formatPick({ text: 'Something odd' })).toBe('Something odd');
    expect(teamCode('Unknown Team')).toBe('Team');
  });
});

describe('pickLogos', () => {
  test('spread pick shows the picked team', () => {
    expect(pickLogos({ ...base, text: 'New England Patriots +6' })).toEqual(['/logos/Patriots.png']);
  });
  test('total shows away then home', () => {
    expect(pickLogos({ ...base, text: 'Buffalo Bills New England Patriots Over 44.5' })).toEqual(['/logos/Patriots.png', '/logos/Bills.png']);
  });
  test('nothing without team data', () => {
    expect(pickLogos({ text: 'x' })).toEqual([]);
  });
});
