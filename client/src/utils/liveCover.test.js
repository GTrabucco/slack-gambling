import { describe, expect, test } from 'vitest';
import { describeLiveMargin, liveMargin, liveStatus } from './liveCover';

const score = { home_score: 21, away_score: 17 };

describe('liveCover', () => {
  test('spread margins from each side', () => {
    expect(liveMargin('away', 2.5, score)).toBe(-1.5);
    expect(liveMargin('home', -2.5, score)).toBe(1.5);
  });
  test('totals', () => {
    expect(liveMargin('over', 40.5, score)).toBe(-2.5);
    expect(liveMargin('under', 40.5, score)).toBe(2.5);
  });
  test('missing data', () => {
    expect(liveMargin('home', -3, {})).toBeNull();
    expect(liveStatus(null, -3, score)).toBeNull();
  });
  test('labels', () => {
    expect(describeLiveMargin(4)).toBe('Covering by 4');
    expect(describeLiveMargin(-1.5)).toBe('Down 1.5');
    expect(describeLiveMargin(0)).toBe('Push');
  });
});
