import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useAuth0 } from "@auth0/auth0-react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import { BsFlag } from "react-icons/bs";
import apiClient from "../../services/apiClient";
import pickService from "../../services/pickService";
import userService from "../../services/userService";
import ResultIcon from "../Common/ResultIcon";
import StevenSelect from "../Common/StevenSelect";
import { ResponsivePickLabel } from "../Common/PickLabel";
import { resultColors } from "../../theme";
import { formatRecord } from "../../utils/formatRecord";
import { formatPick } from "../../utils/pickText";
import { pickTypeLabel } from "../../utils/pickChanges";
import { StevenTableContainer, StevenTable, StevenTableBody, StevenTableRow, StevenTableCell } from "../Common/StevenTable";

const ALL = "All";

// Neutral color for pushes so a break-even pick or week doesn't read as a loss.
const resultColor = (result) => (result > 0 ? resultColors.win.text : result < 0 ? resultColors.loss.text : "text.secondary");
const signed = (n) => (n > 0 ? `+${n}` : String(n));
const sumResults = (picks) => picks.reduce((acc, p) => acc + (p.result || 0), 0);

const recordOf = (picks) => picks.reduce((rec, p) => {
    if (p.result === 1) rec.wins++;
    else if (p.result === -1) rec.losses++;
    else if (p.result === 0) rec.pushes++;
    return rec;
}, { wins: 0, losses: 0, pushes: 0 });

// Groups newest first. With "All" seasons, weeks are grouped per season so
// Week 1 of one season never merges with Week 1 of another.
const groupPicks = (picks, allSeasons) => {
    const groups = new Map();
    picks.forEach((pick) => {
        const key = `${allSeasons ? pick.season ?? "" : ""}|${pick.week ?? ""}`;
        if (!groups.has(key)) groups.set(key, { key, season: pick.season, week: pick.week, picks: [] });
        groups.get(key).picks.push(pick);
    });
    const num = (v) => (v == null || v === "" ? -Infinity : Number(v));
    return [...groups.values()]
        .sort((a, b) => (allSeasons ? num(b.season) - num(a.season) : 0) || num(b.week) - num(a.week))
        .map((g) => ({ ...g, picks: g.picks.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)) }));
};

const groupLabel = ({ season, week }, allSeasons) => {
    const weekText = week == null || week === "" ? "No week" : `Week ${week}`;
    return allSeasons && season != null ? `${season} · ${weekText}` : weekText;
};

const PickHistory = () => {
    const { user } = useAuth0();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const userParam = searchParams.get("user");
    const username = userParam || user?.name;
    const isOwnPage = !userParam || userParam === user?.name;

    const [seasons, setSeasons] = useState([]);
    const [seasonsStatus, setSeasonsStatus] = useState("loading");
    const [seasonsAttempt, setSeasonsAttempt] = useState(0);
    const [history, setHistory] = useState({ key: null, picks: [] });
    const [status, setStatus] = useState("loading");
    const [attempt, setAttempt] = useState(0);
    const [viewedDisplayName, setViewedDisplayName] = useState("");

    const seasonOptions = [ALL, ...seasons];
    const requested = searchParams.get("season");
    const selectedSeason = seasonOptions.includes(requested) ? requested : seasons[0] || "";
    const allSeasons = selectedSeason === ALL;

    useEffect(() => {
        if (isOwnPage) return undefined;
        let active = true;
        setViewedDisplayName("");
        userService.getByUsername(userParam)
            .then((res) => active && setViewedDisplayName(res.data?.[0]?.displayName || ""))
            .catch(() => {});
        return () => { active = false; };
    }, [userParam, isOwnPage]);

    useEffect(() => {
        let active = true;
        setSeasonsStatus("loading");
        apiClient.get("/api/seasons")
            .then((res) => {
                if (!active) return;
                setSeasons((res.data || []).map(String));
                setSeasonsStatus("ready");
            })
            .catch(() => active && setSeasonsStatus("error"));
        return () => { active = false; };
    }, [seasonsAttempt]);

    // Responses for a season or player that's no longer selected are ignored.
    const requestKey = selectedSeason && username ? `${username}|${selectedSeason}` : null;
    useEffect(() => {
        if (!requestKey) return undefined;
        let active = true;
        setStatus("loading");
        pickService.getPickHistory(username, allSeasons ? null : selectedSeason)
            .then((res) => {
                if (!active) return;
                setHistory({ key: requestKey, picks: res.data || [] });
                setStatus("ready");
            })
            .catch(() => active && setStatus("error"));
        return () => { active = false; };
    }, [requestKey, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

    // Only show picks that belong to the current player and season.
    const picks = history.key === requestKey ? history.picks : [];
    const groups = useMemo(() => groupPicks(picks, allSeasons), [picks, allSeasons]);
    const total = sumResults(picks);
    const record = recordOf(picks);
    const viewedName = viewedDisplayName || (userParam || "").split("@")[0];

    const chooseSeason = (value) => {
        const next = new URLSearchParams(searchParams);
        next.set("season", value);
        setSearchParams(next, { replace: true });
    };

    const disputePick = (pick) => {
        navigate("/reportissue", { state: { description: `I want to dispute: Week ${pick.week}: ${pick.text}` } });
    };

    const message = (text, onRetry) => (
        <Box role={onRetry ? "alert" : undefined} sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 2, px: 2, py: 2, minHeight: 56 }}>
            <Typography sx={{ fontSize: 14, color: "text.secondary" }}>{text}</Typography>
            {onRetry && <Button size="small" onClick={onRetry} sx={{ textTransform: "none", fontWeight: 600, minHeight: 36 }}>Try again</Button>}
        </Box>
    );

    const renderBody = () => {
        if (seasonsStatus === "error") return message("Couldn't load the seasons.", () => setSeasonsAttempt((n) => n + 1));
        if (status === "error") return message("Couldn't load these picks.", () => setAttempt((n) => n + 1));
        if (seasonsStatus === "ready" && seasons.length === 0) return message("No graded picks yet. They show up here once games finish.");
        if (history.key !== requestKey) {
            return (
                <Box aria-hidden="true">
                    {Array.from({ length: 6 }, (_, i) => (
                        <Box key={i} sx={{ display: "flex", gap: 2, alignItems: "center", px: 2, py: 1.5, borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                            <Skeleton variant="circular" width={14} height={14} />
                            <Skeleton variant="text" sx={{ flex: 1 }} />
                            <Skeleton variant="text" width={24} />
                        </Box>
                    ))}
                </Box>
            );
        }
        if (picks.length === 0) {
            return message(isOwnPage
                ? "No graded picks here yet. They show up once your games finish."
                : `${viewedName} has no graded picks here yet.`);
        }

        return (
            <StevenTableContainer sx={{ border: "none", borderRadius: 0 }}>
                <StevenTable aria-label={`${isOwnPage ? "Your" : `${viewedName}'s`} picks, ${allSeasons ? "all seasons" : `${selectedSeason} season`}`}>
                    {groups.map((group) => {
                        const weekTotal = sumResults(group.picks);
                        return (
                            <StevenTableBody key={group.key}>
                                <StevenTableRow sx={{ "& > *": { bgcolor: "action.hover", borderBottom: "1px solid rgba(255,255,255,0.12)" } }}>
                                    <StevenTableCell component="th" scope="rowgroup" sx={{ fontSize: 13, fontWeight: 700 }}>
                                        {groupLabel(group, allSeasons)}
                                    </StevenTableCell>
                                    <StevenTableCell align="right" sx={{ fontSize: 13, fontWeight: 800, color: resultColor(weekTotal), fontVariantNumeric: "tabular-nums" }}>
                                        {signed(weekTotal)}<span className="visually-hidden"> points this week</span>
                                    </StevenTableCell>
                                    {isOwnPage && <StevenTableCell aria-hidden="true" />}
                                </StevenTableRow>
                                {group.picks.map((pick) => (
                                    <StevenTableRow key={pick._id}>
                                        <StevenTableCell sx={{ whiteSpace: "normal", wordBreak: "break-word", width: "100%" }}>
                                            <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1 }}>
                                                <Box sx={{ pt: "3px" }}><ResultIcon result={pick.result} /></Box>
                                                <Box sx={{ minWidth: 0 }}>
                                                    <Typography component="div" sx={{ fontSize: 14, fontWeight: 600, color: resultColor(pick.result) === "text.secondary" ? "text.primary" : resultColor(pick.result) }}>
                                                        <ResponsivePickLabel pick={pick} />
                                                    </Typography>
                                                    <Typography component="div" sx={{ fontSize: 12, color: "text.secondary" }}>
                                                        {pickTypeLabel(pick.type)}
                                                    </Typography>
                                                </Box>
                                            </Box>
                                        </StevenTableCell>
                                        <StevenTableCell align="right" sx={{ fontWeight: 800, fontVariantNumeric: "tabular-nums", color: resultColor(pick.result) }}>
                                            {pick.result == null ? "–" : signed(pick.result)}
                                        </StevenTableCell>
                                        {isOwnPage && (
                                            <StevenTableCell align="right" sx={{ pl: 0, pr: 1 }}>
                                                <Button
                                                    size="small"
                                                    onClick={() => disputePick(pick)}
                                                    aria-label={`Dispute week ${pick.week}: ${formatPick(pick)}`}
                                                    startIcon={<BsFlag size={14} />}
                                                    sx={{
                                                        minHeight: 44, minWidth: 44, textTransform: "none", fontWeight: 600, color: "text.secondary",
                                                        "&:hover": { color: "text.primary" },
                                                        "& .MuiButton-startIcon": { mr: { xs: 0, sm: 0.75 }, ml: { xs: 0, sm: -0.5 } },
                                                    }}
                                                >
                                                    <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>Dispute</Box>
                                                </Button>
                                            </StevenTableCell>
                                        )}
                                    </StevenTableRow>
                                ))}
                            </StevenTableBody>
                        );
                    })}
                </StevenTable>
            </StevenTableContainer>
        );
    };

    const loaded = history.key === requestKey && status !== "error";

    return (
        <Box sx={{ maxWidth: 720, mx: "auto", px: 2, pt: 2, pb: 3 }}>
            <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 2, mb: 2 }}>
                <Box sx={{ minWidth: 0 }}>
                    <Typography variant="h5" component="h1" sx={{ fontWeight: 700 }}>
                        {isOwnPage ? "My Pick History" : `${viewedName}'s Pick History`}
                    </Typography>
                    <Typography sx={{ fontSize: 14, color: "text.secondary", mt: 0.25, fontVariantNumeric: "tabular-nums" }}>
                        {loaded && picks.length > 0 ? (
                            <>
                                <Box component="span" sx={{ fontWeight: 800, color: resultColor(total) === "text.secondary" ? "text.primary" : resultColor(total) }}>
                                    {signed(total)} pts
                                </Box>
                                {` · ${formatRecord(record)}`}
                            </>
                        ) : "\u00a0"}
                    </Typography>
                </Box>
                {seasons.length > 0 && (
                    <>
                        <span id="history-season-label" className="visually-hidden">Season</span>
                        <StevenSelect
                            fullWidth={false}
                            size="small"
                            value={selectedSeason}
                            onChange={(e) => chooseSeason(e.target.value)}
                            options={seasonOptions.map((s) => ({ value: s, label: s === ALL ? "All seasons" : `${s} season` }))}
                            labelId="history-season-label"
                            sx={{ minWidth: 140, flexShrink: 0 }}
                        />
                    </>
                )}
            </Box>

            <Box sx={{ bgcolor: "background.paper", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 2, overflow: "hidden" }}>
                {renderBody()}
            </Box>
        </Box>
    );
};

export default PickHistory;
