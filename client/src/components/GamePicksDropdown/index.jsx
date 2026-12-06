import { useState } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Collapse from "@mui/material/Collapse";
import ButtonBase from "@mui/material/ButtonBase";
import { BsChevronDown } from "react-icons/bs";
import ResultIcon from "../Common/ResultIcon";
import UserHistoryLink from "../Common/UserHistoryLink";
import { resultColors } from "../../theme";

const TYPE_ORDER = ["favorite", "dog", "over", "under", "gotw"];
const TYPE_LABELS = { favorite: "Fav", dog: "Dog", over: "Over", under: "Under", gotw: "GOTW" };

const formatLine = (val) => {
    const n = parseFloat(val);
    if (isNaN(n)) return val ?? "";
    return n > 0 ? `+${n}` : `${n}`;
};

// What the pick was on: "Over 47.5", "Under 47.5", or "<Team> -3.5".
const describePick = (pick, homeTeam, awayTeam) => {
    const text = pick.text || "";
    if (text.includes(" Over ")) return { side: "over", label: `Over ${pick.value}` };
    if (text.includes(" Under ")) return { side: "under", label: `Under ${pick.value}` };
    const team = text.startsWith(homeTeam) ? homeTeam : text.startsWith(awayTeam) ? awayTeam : null;
    const short = (team || text).split(" ").pop();
    return { side: team === homeTeam ? "home" : team === awayTeam ? "away" : null, label: `${short} ${formatLine(pick.value)}` };
};

// While a game is live: is this pick currently winning (1), losing (-1) or pushing (0)?
const liveStatus = (side, value, liveScore) => {
    const home = parseFloat(liveScore?.home_score);
    const away = parseFloat(liveScore?.away_score);
    const line = parseFloat(value);
    if (!side || isNaN(home) || isNaN(away) || isNaN(line)) return null;
    let margin;
    if (side === "over") margin = home + away - line;
    else if (side === "under") margin = line - (home + away);
    else if (side === "home") margin = home + line - away;
    else margin = away + line - home;
    return Math.sign(margin);
};

const LIVE_LABELS = { 1: "Covering", [-1]: "Not covering", 0: "Push" };
const LIVE_COLORS = { 1: resultColors.win.text, [-1]: resultColors.loss.text, 0: resultColors.push.text };

// Collapsible list of everyone's picks on a game that has started or finished.
const GamePicksDropdown = ({ picks, homeTeam, awayTeam, isCompleted, liveScore, nameFor, currentUser }) => {
    const [open, setOpen] = useState(false);

    const rows = [...picks]
        .map(p => ({ pick: p, name: nameFor(p.username), ...describePick(p, homeTeam, awayTeam) }))
        .sort((a, b) =>
            TYPE_ORDER.indexOf(a.pick.type) - TYPE_ORDER.indexOf(b.pick.type) ||
            a.label.localeCompare(b.label) ||
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
        );

    const graded = isCompleted ? rows.filter(r => r.pick.result != null) : [];
    const wins = graded.filter(r => r.pick.result === 1).length;
    const summary = rows.length === 0
        ? "No picks on this game"
        : `${rows.length} ${rows.length === 1 ? "pick" : "picks"}${graded.length ? ` · ${wins}/${graded.length} hit` : ""}`;

    return (
        <Box sx={{ borderTop: "1px solid rgba(255,255,255,0.08)", mt: 1 }}>
            <ButtonBase
                onClick={() => setOpen(o => !o)}
                disabled={rows.length === 0}
                aria-expanded={open}
                sx={{ width: "100%", display: "flex", justifyContent: "space-between", px: 1.5, py: 1, color: "text.secondary" }}
            >
                <Typography variant="body2" sx={{ fontSize: "0.8rem", fontWeight: 600 }}>
                    Who's got action?
                </Typography>
                <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                    <Typography variant="body2" sx={{ fontSize: "0.8rem" }}>{summary}</Typography>
                    {rows.length > 0 && (
                        <BsChevronDown
                            aria-hidden="true"
                            style={{ transition: "transform 0.2s", transform: open ? "rotate(180deg)" : "none" }}
                        />
                    )}
                </Box>
            </ButtonBase>
            <Collapse in={open} unmountOnExit>
                <Box sx={{ px: 1.5, pb: 1.25 }}>
                    {rows.map(({ pick, name, side, label }) => {
                        const isMe = pick.username === currentUser;
                        const live = !isCompleted ? liveStatus(side, pick.value, liveScore) : null;
                        return (
                            <Box
                                key={pick._id ?? `${pick.username}-${pick.type}`}
                                sx={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 1,
                                    py: 0.5,
                                    px: 0.75,
                                    borderRadius: 1,
                                    bgcolor: isMe ? "rgba(255,255,255,0.06)" : "transparent",
                                }}
                            >
                                <Typography sx={{ flex: 1, minWidth: 0, fontSize: "0.85rem", fontWeight: isMe ? 700 : 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                    <UserHistoryLink username={pick.username}>{name}</UserHistoryLink>
                                </Typography>
                                <Typography sx={{ fontSize: "0.7rem", color: "text.disabled", width: 40, textAlign: "right", flexShrink: 0 }}>
                                    {TYPE_LABELS[pick.type] ?? pick.type}
                                </Typography>
                                <Typography sx={{ fontSize: "0.85rem", fontWeight: 600, width: 96, textAlign: "right", flexShrink: 0 }}>
                                    {label}
                                </Typography>
                                <Box sx={{ width: 22, display: "flex", justifyContent: "center", flexShrink: 0 }}>
                                    {isCompleted && pick.result != null ? (
                                        <ResultIcon result={pick.result} size={16} />
                                    ) : live != null ? (
                                        <Box
                                            role="img"
                                            aria-label={LIVE_LABELS[live]}
                                            title={LIVE_LABELS[live]}
                                            sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: LIVE_COLORS[live] }}
                                        />
                                    ) : null}
                                </Box>
                            </Box>
                        );
                    })}
                    {!isCompleted && (
                        <Typography sx={{ fontSize: "0.7rem", color: "text.disabled", mt: 0.5 }}>
                            Dots show who's covering right now.
                        </Typography>
                    )}
                </Box>
            </Collapse>
        </Box>
    );
};

export default GamePicksDropdown;
