// Readable pick labels.
//   Totals:  "Patriots @ Bills · Under 44.5"   (short: "NE @ BUF · Under 44.5")
//   Spreads: "Bills -6 vs Patriots"            (short: "BUF -6 vs NE")
//            "Patriots +6 @ Bills"              (short: "NE +6 @ BUF")

const TEAM_CODES = {
    "Arizona Cardinals": "ARI", "Atlanta Falcons": "ATL", "Baltimore Ravens": "BAL", "Buffalo Bills": "BUF",
    "Carolina Panthers": "CAR", "Chicago Bears": "CHI", "Cincinnati Bengals": "CIN", "Cleveland Browns": "CLE",
    "Dallas Cowboys": "DAL", "Denver Broncos": "DEN", "Detroit Lions": "DET", "Green Bay Packers": "GB",
    "Houston Texans": "HOU", "Indianapolis Colts": "IND", "Jacksonville Jaguars": "JAX", "Kansas City Chiefs": "KC",
    "Las Vegas Raiders": "LV", "Los Angeles Chargers": "LAC", "Los Angeles Rams": "LAR", "Miami Dolphins": "MIA",
    "Minnesota Vikings": "MIN", "New England Patriots": "NE", "New Orleans Saints": "NO", "New York Giants": "NYG",
    "New York Jets": "NYJ", "Philadelphia Eagles": "PHI", "Pittsburgh Steelers": "PIT", "San Francisco 49ers": "SF",
    "Seattle Seahawks": "SEA", "Tampa Bay Buccaneers": "TB", "Tennessee Titans": "TEN", "Washington Commanders": "WAS",
};

export const teamCode = (team = "") => TEAM_CODES[team] ?? team.split(" ").pop();
export const teamNickname = (team = "") => team.split(" ").pop();

export const formatLineValue = (val) => {
    const n = parseFloat(val);
    if (isNaN(n)) return val ?? "";
    return n > 0 ? `+${n}` : `${n}`;
};

// A pick label as parts, so each team can be drawn with its logo:
// [{ team, label }, { text }, ...]. formatPick joins them into plain text.
export const pickParts = (pick, { short = false } = {}) => {
    if (!pick) return [];
    const { homeTeam, awayTeam, text = "", value } = pick;
    if (!homeTeam || !awayTeam) return [{ text }];
    const name = short ? teamCode : teamNickname;
    const team = (t) => ({ team: t, label: name(t) });

    const total = text.includes(" Over ") ? "Over" : text.includes(" Under ") ? "Under" : null;
    if (total) return [team(awayTeam), { text: " @ " }, team(homeTeam), { text: ` · ${total} ${value}` }];

    if (text.startsWith(homeTeam)) return [team(homeTeam), { text: ` ${formatLineValue(value)} vs ` }, team(awayTeam)];
    if (text.startsWith(awayTeam)) return [team(awayTeam), { text: ` ${formatLineValue(value)} @ ` }, team(homeTeam)];
    return [{ text }];
};

export const formatPick = (pick, options) =>
    pickParts(pick, options).map(part => part.label ?? part.text).join("");

export const logoFor = (team) => `/logos/${teamNickname(team)}.png`;

// Logos for a pick: the picked team for a spread, both teams (away, home) for a total.
export const pickLogos = (pick) => {
    if (!pick?.homeTeam || !pick?.awayTeam) return [];
    const { homeTeam, awayTeam, text = "" } = pick;
    if (text.includes(" Over ") || text.includes(" Under ")) return [logoFor(awayTeam), logoFor(homeTeam)];
    if (text.startsWith(homeTeam)) return [logoFor(homeTeam)];
    if (text.startsWith(awayTeam)) return [logoFor(awayTeam)];
    return [];
};
