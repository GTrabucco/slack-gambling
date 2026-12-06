import { describe, expect, test } from 'vitest';
import { formatRecord } from './formatRecord';

describe('formatRecord', () => {
  test('omits pushes when zero', () => {
    expect(formatRecord({ wins: 4, losses: 1, pushes: 0 })).toBe('4-1');
  });
  test('includes pushes when non-zero', () => {
    expect(formatRecord({ wins: 3, losses: 1, pushes: 1 })).toBe('3-1-1');
  });
  test('handles missing record', () => {
    expect(formatRecord(undefined)).toBe('');
  });
});
