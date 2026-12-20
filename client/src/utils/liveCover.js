// How a pick stands against the live score. Positive margin = covering.
//   side: "home" | "away" | "over" | "under"
export const liveMargin = (side, value, liveScore) => {
    const home = parseFloat(liveScore?.home_score);
    const away = parseFloat(liveScore?.away_score);
    const line = parseFloat(value);
    if (!side || isNaN(home) || isNaN(away) || isNaN(line)) return null;
    if (side === "over") return home + away - line;
    if (side === "under") return line - (home + away);
    if (side === "home") return home + line - away;
    return away + line - home;
};

// While a game is live: is this pick currently winning (1), losing (-1) or pushing (0)?
export const liveStatus = (side, value, liveScore) => {
    const margin = liveMargin(side, value, liveScore);
    return margin == null ? null : Math.sign(margin);
};

// "Covering by 4", "Down 3.5", "Push".
export const describeLiveMargin = (margin) => {
    if (margin == null) return null;
    if (margin === 0) return "Push";
    const abs = Math.abs(Math.round(margin * 10) / 10);
    return margin > 0 ? `Covering by ${abs}` : `Down ${abs}`;
};
