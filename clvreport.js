// Pure closing-line-value (CLV) logic shared by the CLV reports. No database or network
// access here: server.js fetches picks, games and final scores, then calls these.

// Closing line value for one pick, in points: positive means the pick's line was better
// than where the game closed. Returns null when the pick has no comparable closing line
// (non-spread/total pick types, unparseable value, or the game has no stored line).
export function computePickClv(pick, game) {
    const pickValue = parseFloat(pick.value);
    if (isNaN(pickValue)) return null;

    let closingLine = null;
    let clv = null;

    if (pick.type === 'favorite' || pick.type === 'dog') {
        // Determine which side was picked from the text (team name is everything before the last token)
        const pickedTeam = (pick.text || '').trim().split(' ').slice(0, -1).join(' ');
        const isHome = pickedTeam === pick.homeTeam;
        closingLine = isHome ? game.home_spread : game.away_spread;
        if (closingLine == null) return null;
        clv = pickValue - closingLine;
    } else if (pick.type === 'over') {
        closingLine = game.over;
        if (closingLine == null) return null;
        clv = closingLine - pickValue;
    } else if (pick.type === 'under') {
        closingLine = game.under ?? game.over;
        if (closingLine == null) return null;
        clv = pickValue - closingLine;
    } else {
        return null;
    }

    // Lines entered via Manage Games are stored as typed (e.g. "+5.5"); normalize to a number.
    closingLine = parseFloat(closingLine);
    if (isNaN(closingLine) || isNaN(clv)) return null;

    return { pickValue, closingLine, clv: parseFloat(clv.toFixed(1)) };
}

// Grades a spread/total pick at an arbitrary line against the final score:
// 1 = win, -1 = loss, 0 = push, null = not gradable (unknown side or pick type).
export function gradePickAtLine(pick, rawLine, homeScore, awayScore) {
    const line = parseFloat(rawLine); // guard: string lines like "+5.5" would concatenate below
    if (isNaN(line)) return null;
    let margin;
    if (pick.type === 'favorite' || pick.type === 'dog') {
        const pickedTeam = (pick.text || '').trim().split(' ').slice(0, -1).join(' ');
        if (pickedTeam === pick.homeTeam) margin = homeScore - awayScore + line;
        else if (pickedTeam === pick.awayTeam) margin = awayScore - homeScore + line;
        else return null;
    } else if (pick.type === 'over') {
        margin = homeScore + awayScore - line;
    } else if (pick.type === 'under') {
        margin = line - (homeScore + awayScore);
    } else {
        return null;
    }
    return margin > 0 ? 1 : margin < 0 ? -1 : 0;
}

// Which side of CLV a report looks at.
//   NEGATIVE ("Lazy Tax"): the line closed better for the player than the line they took.
//   POSITIVE ("Beat the Close"): the player's line beat where the game closed.
export const CLV_SIDE = { NEGATIVE: -1, POSITIVE: 1 };

// Picks on the given side of CLV, with their CLV details. Picks without a closing line
// (including GOTW) are never candidates.
export function findClvCandidates(picks, gameMap, side) {
    const candidates = [];
    for (const pick of picks) {
        const game = gameMap[String(pick.gameId)];
        if (!game) continue;
        const clv = computePickClv(pick, game);
        if (clv && Math.sign(clv.clv) === side) candidates.push({ pick, ...clv });
    }
    return candidates;
}

// Per (season, user): the record as graded vs. the record if every candidate pick had been
// taken at the closing line instead. Every other pick keeps its real result, so `actual`
// matches the leaderboard.
//   scoresByWeek: { "season|week": { [gameId]: { homeScore, awayScore } } } for completed games.
//   points: how far the record moves, always counted in the report's direction —
//     NEGATIVE side: points the closing line would have added (lazy tax paid).
//     POSITIVE side: points the closing line would have taken away (gained from CLV).
// A pick whose re-grade at its own line doesn't reproduce the stored result (bad score or
// line data) is left unchanged.
export function buildClvRegradeRows({ picks, users, candidates, scoresByWeek, side }) {
    const userMap = {};
    for (const u of users) userMap[u.username] = u;

    const rows = {};
    const rowFor = (pick) => {
        const key = `${pick.season}|${pick.username}`;
        if (!rows[key]) {
            const u = userMap[pick.username];
            rows[key] = {
                season: pick.season,
                username: pick.username,
                displayName: u?.displayName || pick.username.split('@')[0],
                donationAmount: Number(u?.donationAmount) || 0,
                actual: { wins: 0, losses: 0, pushes: 0 },
                atClose: { wins: 0, losses: 0, pushes: 0 },
                lines: 0,
                points: 0,
                flips: [],
            };
        }
        return rows[key];
    };
    const tally = (record, result) => {
        if (result === 1) record.wins++;
        else if (result === -1) record.losses++;
        else record.pushes++;
    };

    const regraded = new Map();
    for (const c of candidates) {
        const game = scoresByWeek[`${c.pick.season}|${c.pick.week}`]?.[String(c.pick.gameId)];
        if (!game) continue;
        const home = parseFloat(game.homeScore);
        const away = parseFloat(game.awayScore);
        if (Number.isNaN(home) || Number.isNaN(away)) continue;
        if (gradePickAtLine(c.pick, c.pickValue, home, away) !== c.pick.result) continue;
        const closingResult = gradePickAtLine(c.pick, c.closingLine, home, away);
        if (closingResult == null) continue;
        regraded.set(c.pick, { ...c, closingResult });
    }

    for (const pick of picks) {
        const row = rowFor(pick);
        tally(row.actual, pick.result);
        const r = regraded.get(pick);
        if (!r) {
            tally(row.atClose, pick.result);
            continue;
        }
        row.lines++;
        tally(row.atClose, r.closingResult);
        if (r.closingResult !== pick.result) {
            // NEGATIVE: closing helps, so closing - actual > 0. POSITIVE: actual - closing > 0.
            row.points += (pick.result - r.closingResult) * side;
            row.flips.push({
                week: pick.week,
                text: pick.text,
                type: pick.type,
                pickValue: r.pickValue,
                closingLine: r.closingLine,
                clv: r.clv,
                actualResult: pick.result,
                closingResult: r.closingResult,
            });
        }
    }

    const out = Object.values(rows);
    for (const row of out) row.flips.sort((a, b) => a.week - b.week);
    out.sort((a, b) => b.points - a.points || b.lines - a.lines);
    return out;
}
