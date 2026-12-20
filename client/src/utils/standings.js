// Helpers for the Standings page. Rows come from /api/leaderboard, already in
// rank order: points, then (2026+) GOTW wins, fewest 0/5 weeks, most 5/5
// weeks, most winning weeks.

export const hasGotwSeason = (season) => parseInt(season) >= 2026;
export const perfectScoreFor = (season) => (hasGotwSeason(season) ? 5 : 4);

// Tiebreakers in the order they're applied, and which direction wins.
export const tiebreakers = (season) => [
    ...(hasGotwSeason(season) ? [{ key: "gotwWins", better: "more" }] : []),
    { key: "zeroWeeks", better: "fewer" },
    { key: "perfectWeeks", better: "more" },
    { key: "winningWeeks", better: "more" },
];

// The first tiebreaker that separates two players on the same points.
const decidingKey = (a, b, season) =>
    tiebreakers(season).find(({ key }) => (a[key] || 0) !== (b[key] || 0))?.key ?? null;

// Adds rank (shared on a true tie), tied (shares its rank) and decidedBy
// (tiebreaker columns that split this row from a neighbor on equal points).
export const rankStandings = (rows, season) => {
    const ranked = [];
    rows.forEach((row, i) => {
        const prev = ranked[i - 1];
        const sameAsPrev = prev && prev.score === row.score && decidingKey(prev, row, season) === null;
        ranked.push({ ...row, rank: sameAsPrev ? prev.rank : i + 1, tied: false, decidedBy: [] });
    });
    ranked.forEach((row, i) => {
        [ranked[i - 1], ranked[i + 1]].forEach((other) => {
            if (!other || other.score !== row.score) return;
            if (other.rank === row.rank) {
                row.tied = true;
                return;
            }
            const key = decidingKey(row, other, season);
            if (key && !row.decidedBy.includes(key)) row.decidedBy.push(key);
        });
    });
    return ranked;
};

// Sort keys and the direction that counts as "best first".
export const SORT_DEFAULT_DIR = {
    rank: "asc",
    score: "desc",
    gotwWins: "desc",
    zeroWeeks: "asc",
    perfectWeeks: "desc",
    winningWeeks: "desc",
    clvTotal: "desc",
    clvAvg: "desc",
};

// Sort by a column; missing values go last, ties fall back to rank.
export const sortStandings = (rows, key, dir) => {
    if (key === "rank") return dir === "asc" ? rows : [...rows].reverse();
    const sign = dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
        const av = a[key];
        const bv = b[key];
        if (av == null && bv == null) return a.rank - b.rank;
        if (av == null) return 1;
        if (bv == null) return -1;
        return av === bv ? a.rank - b.rank : (av - bv) * sign;
    });
};

export const ordinal = (n) => {
    const tens = n % 100;
    if (tens >= 11 && tens <= 13) return `${n}th`;
    return `${n}${{ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"}`;
};

export const formatPoints = (score) => (score > 0 ? `+${score}` : String(score ?? 0));

export const formatClv = (value, digits) => {
    if (value == null) return "–";
    const fixed = value.toFixed(digits);
    return value > 0 && Number(fixed) !== 0 ? `+${fixed}` : fixed;
};

// "up", "down" or null when the value is too small to mean anything.
export const clvTrend = (value, threshold) => {
    if (value == null || Math.abs(value) < threshold) return null;
    return value > 0 ? "up" : "down";
};
