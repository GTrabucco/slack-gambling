import { describe, it, expect } from '@jest/globals';
import {
    computePickClv,
    gradePickAtLine,
    findClvCandidates,
    buildClvRegradeRows,
    CLV_SIDE,
} from '../clvreport.js';

// Philadelphia Eagles (home) 24, Dallas Cowboys (away) 20: margin 4, total 44.
const HOME = 'Philadelphia Eagles';
const AWAY = 'Dallas Cowboys';
const SCORES = { '2025|1': { '100': { homeScore: '24', awayScore: '20' } } };
const USERS = [{ username: 'alice@x.com', displayName: 'Alice', donationAmount: 5 }];

const pick = (overrides) => ({
    username: 'alice@x.com',
    season: 2025,
    week: 1,
    gameId: 100,
    homeTeam: HOME,
    awayTeam: AWAY,
    ...overrides,
});

// Runs the full report pipeline for one side, the same way server.js does.
const report = (picks, game, side) => {
    const gameMap = { '100': game };
    const candidates = findClvCandidates(picks, gameMap, side);
    return buildClvRegradeRows({ picks, users: USERS, candidates, scoresByWeek: SCORES, side });
};

describe('computePickClv', () => {
    it('is positive when the spread taken beats the close', () => {
        const p = pick({ type: 'favorite', text: `${HOME} -3`, value: -3 });
        expect(computePickClv(p, { home_spread: -4.5 })).toEqual({ pickValue: -3, closingLine: -4.5, clv: 1.5 });
    });

    it('normalizes string closing lines typed into Manage Games', () => {
        const p = pick({ type: 'dog', text: `${AWAY} +3`, value: 3 });
        expect(computePickClv(p, { away_spread: '+4.5' })).toEqual({ pickValue: 3, closingLine: 4.5, clv: -1.5 });
    });

    it('returns null for pick types with no closing line', () => {
        expect(computePickClv(pick({ type: 'gotw', value: 1 }), { over: 44 })).toBeNull();
    });
});

describe('gradePickAtLine', () => {
    it('grades a spread win, loss and push', () => {
        const p = pick({ type: 'favorite', text: `${HOME} -3` });
        expect(gradePickAtLine(p, -3, 24, 20)).toBe(1);
        expect(gradePickAtLine(p, -4.5, 24, 20)).toBe(-1);
        expect(gradePickAtLine(p, -4, 24, 20)).toBe(0);
    });
});

describe('Beat the Close report (positive CLV)', () => {
    it('counts a win the closing line would have turned into a loss as 2 points gained', () => {
        const p = pick({ type: 'favorite', text: `${HOME} -3`, value: -3, result: 1 });
        const [row] = report([p], { home_spread: -4.5 }, CLV_SIDE.POSITIVE);
        expect(row.actual).toEqual({ wins: 1, losses: 0, pushes: 0 });
        expect(row.atClose).toEqual({ wins: 0, losses: 1, pushes: 0 });
        expect(row.points).toBe(2);
        expect(row.lines).toBe(1);
        expect(row.flips).toEqual([expect.objectContaining({
            week: 1, pickValue: -3, closingLine: -4.5, clv: 1.5, actualResult: 1, closingResult: -1,
        })]);
    });

    it('counts a win the closing line would have pushed as 1 point gained', () => {
        const p = pick({ type: 'over', text: 'Over 40', value: 40, result: 1 });
        const [row] = report([p], { over: 44 }, CLV_SIDE.POSITIVE);
        expect(row.atClose).toEqual({ wins: 0, losses: 0, pushes: 1 });
        expect(row.points).toBe(1);
    });

    it('counts a better line that did not change the result, with no points', () => {
        const p = pick({ type: 'favorite', text: `${HOME} -1`, value: -1, result: 1 });
        const [row] = report([p], { home_spread: -2 }, CLV_SIDE.POSITIVE);
        expect(row.lines).toBe(1);
        expect(row.points).toBe(0);
        expect(row.flips).toEqual([]);
    });

    it('ignores negative-CLV picks, which keep their real result', () => {
        const p = pick({ type: 'dog', text: `${AWAY} +3`, value: 3, result: -1 });
        const [row] = report([p], { away_spread: 4.5 }, CLV_SIDE.POSITIVE);
        expect(row.lines).toBe(0);
        expect(row.atClose).toEqual(row.actual);
    });

    it('leaves a pick unchanged when its stored result disagrees with the score data', () => {
        // Stored as a loss, but -3 covers a 24-20 game: bad data, so don't re-grade.
        const p = pick({ type: 'favorite', text: `${HOME} -3`, value: -3, result: -1 });
        const [row] = report([p], { home_spread: -4.5 }, CLV_SIDE.POSITIVE);
        expect(row.lines).toBe(0);
        expect(row.points).toBe(0);
        expect(row.atClose).toEqual(row.actual);
    });

    it('keeps GOTW picks in the actual record so it matches the leaderboard', () => {
        const picks = [
            pick({ type: 'gotw', text: 'GOTW', value: 1, result: 1 }),
            pick({ type: 'favorite', text: `${HOME} -3`, value: -3, result: 1 }),
        ];
        const [row] = report(picks, { home_spread: -4.5 }, CLV_SIDE.POSITIVE);
        expect(row.actual).toEqual({ wins: 2, losses: 0, pushes: 0 });
        expect(row.atClose).toEqual({ wins: 1, losses: 1, pushes: 0 });
    });
});

describe('Lazy Tax report (negative CLV)', () => {
    it('counts a loss the closing line would have turned into a win as 2 points left', () => {
        // Cowboys +3 loses by 1 against a 4-point margin; +4.5 at the close would have covered.
        const p = pick({ type: 'dog', text: `${AWAY} +3`, value: 3, result: -1 });
        const [row] = report([p], { away_spread: 4.5 }, CLV_SIDE.NEGATIVE);
        expect(row.atClose).toEqual({ wins: 1, losses: 0, pushes: 0 });
        expect(row.points).toBe(2);
        expect(row.displayName).toBe('Alice');
        expect(row.donationAmount).toBe(5);
    });

    it('ignores positive-CLV picks', () => {
        const p = pick({ type: 'favorite', text: `${HOME} -3`, value: -3, result: 1 });
        const [row] = report([p], { home_spread: -4.5 }, CLV_SIDE.NEGATIVE);
        expect(row.lines).toBe(0);
        expect(row.points).toBe(0);
    });
});
