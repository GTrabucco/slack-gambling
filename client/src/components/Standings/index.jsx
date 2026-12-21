import { useEffect, useMemo, useState } from "react";
import { Link as RouterLink, useSearchParams } from "react-router";
import { useAuth0 } from "@auth0/auth0-react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Collapse from "@mui/material/Collapse";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import Skeleton from "@mui/material/Skeleton";
import TableSortLabel from "@mui/material/TableSortLabel";
import Typography from "@mui/material/Typography";
import { alpha } from "@mui/material/styles";
import "./style.css";
import { colors, resultColors } from "../../theme";
import apiClient from "../../services/apiClient";
import StevenSelect from "../Common/StevenSelect";
import DonorBadge from "../Common/DonorBadge";
import { formatRecord } from "../../utils/formatRecord";
import {
    SORT_DEFAULT_DIR, clvTrend, formatClv, formatPoints, hasGotwSeason, ordinal,
    perfectScoreFor, rankStandings, sortStandings,
} from "../../utils/standings";
import {
    StevenTableContainer, StevenTable, StevenTableHead, StevenTableBody, StevenTableRow, StevenTableCell,
} from "../Common/StevenTable";

// The full table needs about 1000px; narrower screens get the ranked list.
const WIDE = "@media (min-width: 1000px)";
const ME_TINT = alpha(colors.primary, 0.12);
const CLV_TOTAL_MIN = 0.5;   // smaller totals read as neutral
const CLV_AVG_MIN = 0.05;

const clvColor = (value, threshold) => {
    const trend = clvTrend(value, threshold);
    return trend === "up" ? resultColors.win.text : trend === "down" ? resultColors.loss.text : undefined;
};

// Columns after rank and name, in tiebreak order. `phone` is the short label
// used on the phone sub-line.
const statColumns = (season) => {
    const perfect = perfectScoreFor(season);
    return [
        ...(hasGotwSeason(season) ? [{ key: "gotwWins", label: "GOTW Wins", header: "GOTW", phone: "GOTW" }] : []),
        { key: "zeroWeeks", label: `0/${perfect} Weeks`, header: `0/${perfect} Wks`, phone: `0/${perfect}` },
        { key: "perfectWeeks", label: `${perfect}/${perfect} Weeks`, header: `${perfect}/${perfect} Wks`, phone: `${perfect}/${perfect}` },
        { key: "winningWeeks", label: "Winning Weeks", header: "Won Wks", phone: "Won wks" },
    ];
};

const sortOptions = (season) => [
    { value: "rank", label: "Rank" },
    { value: "score", label: "Points" },
    ...statColumns(season).map(({ key, label }) => ({ value: key, label: key === "zeroWeeks" ? `Fewest ${label}` : label })),
    { value: "clvTotal", label: "Total CLV" },
    { value: "clvAvg", label: "Avg CLV" },
];

const historyLink = (username, season) => `/pickhistory?user=${encodeURIComponent(username)}&season=${encodeURIComponent(season)}`;

const RankBadge = ({ row, isLast }) => {
    const place = `${row.tied ? "Tied " : ""}${ordinal(row.rank)}`;
    const medal = ["GoldMedal", "SilverMedal", "BronzeMedal"][row.rank - 1];
    if (medal) return <img className="medal" src={`/${medal}.svg`} alt={place} width={24} height={24} />;
    if (isLast) return <img className="medal" src="/dumpsterfire.png" alt={`${place}, last place`} width={24} height={24} />;
    return <span>{row.tied ? `T${row.rank}` : row.rank}</span>;
};

// A number that broke a tie on points gets a dotted underline (explained in the footnote).
const Stat = ({ row, column, children }) => {
    const decided = row.decidedBy.includes(column);
    return (
        <Box component="span" sx={decided ? { textDecoration: "underline dotted", textUnderlineOffset: "3px", color: "text.primary" } : undefined}>
            {children}
            {decided && <span className="visually-hidden"> (broke a tie)</span>}
        </Box>
    );
};

const PlayerName = ({ row, isMe, stretch, season }) => (
    <>
        <Box
            component={RouterLink}
            to={historyLink(row.username, season)}
            sx={{
                color: "primary.main",
                fontWeight: isMe ? 700 : 600,
                textDecoration: "none",
                "&:hover": { textDecoration: "underline" },
                "&:focus-visible": { outline: "none" },
                ...(stretch
                    ? { "&::after": { content: '""', position: "absolute", inset: 0 }, "&:focus-visible::after": { outline: `2px solid ${colors.primary}`, outlineOffset: -2 } }
                    : { display: "inline-flex", alignItems: "center", minHeight: 32, "&:focus-visible": { outline: `2px solid ${colors.primary}`, outlineOffset: 2, borderRadius: 0.5 } }),
            }}
        >
            {row.displayName}
            {isMe && <span className="visually-hidden"> (you)</span>}
        </Box>
        {row.donationAmount > 0 && <DonorBadge amount={row.donationAmount} sx={{ marginLeft: 6, position: "relative", zIndex: 1 }} />}
    </>
);

const StateMessage = ({ children, onRetry }) => (
    <Box role={onRetry ? "alert" : undefined} sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 2, px: 2, py: 2, minHeight: 56 }}>
        <Typography sx={{ fontSize: 14, color: "text.secondary" }}>{children}</Typography>
        {onRetry && <Button size="small" onClick={onRetry} sx={{ textTransform: "none", fontWeight: 600, minHeight: 36 }}>Try again</Button>}
    </Box>
);

const Standings = () => {
    const { user } = useAuth0();
    const [searchParams, setSearchParams] = useSearchParams();
    const [seasons, setSeasons] = useState([]);
    const [seasonsStatus, setSeasonsStatus] = useState("loading");
    const [seasonsAttempt, setSeasonsAttempt] = useState(0);
    const [board, setBoard] = useState({ season: null, rows: [] });
    const [boardStatus, setBoardStatus] = useState("loading");
    const [boardAttempt, setBoardAttempt] = useState(0);
    const [clv, setClv] = useState({ season: null, data: {}, failed: false });
    const [sort, setSort] = useState({ key: "rank", dir: "asc" });
    const [showClvHelp, setShowClvHelp] = useState(false);

    const requested = searchParams.get("season");
    const selectedSeason = seasons.includes(requested) ? requested : seasons[0] || "";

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

    // Responses for a season that's no longer selected are ignored, so a quick
    // 2026 → 2025 → 2024 switch can't leave the wrong season on screen.
    useEffect(() => {
        if (!selectedSeason) return undefined;
        let active = true;
        setBoardStatus("loading");
        apiClient.get("/api/leaderboard", { params: { season: selectedSeason } })
            .then((res) => {
                if (!active) return;
                setBoard({ season: selectedSeason, rows: res.data || [] });
                setBoardStatus("ready");
            })
            .catch(() => active && setBoardStatus("error"));
        apiClient.get("/api/clv-summary", { params: { season: selectedSeason } })
            .then((res) => active && setClv({ season: selectedSeason, data: res.data || {}, failed: false }))
            .catch(() => active && setClv({ season: selectedSeason, data: {}, failed: true }));
        return () => { active = false; };
    }, [selectedSeason, boardAttempt]);

    // Everything below is labelled from the season the rows belong to, not the
    // one just picked, so headers and rows always match.
    const season = board.season;
    const clvReady = clv.season === season && !clv.failed;
    const ranked = useMemo(() => {
        const withClv = board.rows.map((row) => ({
            ...row,
            clvTotal: clvReady ? clv.data[row.username]?.total ?? null : null,
            clvAvg: clvReady ? clv.data[row.username]?.average ?? null : null,
        }));
        return rankStandings(withClv, season);
    }, [board.rows, season, clv, clvReady]);
    const rows = useMemo(() => sortStandings(ranked, sort.key, sort.dir), [ranked, sort]);
    const lastRank = ranked.length > 3 ? ranked[ranked.length - 1].rank : null;
    const columns = statColumns(season);
    const busy = boardStatus === "loading" && season !== null;
    const isMe = (row) => row.username === user?.name;

    const chooseSeason = (value) => setSearchParams({ season: value }, { replace: true });
    const sortBy = (key) => setSort((s) => (s.key === key
        ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
        : { key, dir: SORT_DEFAULT_DIR[key] }));
    const ariaSort = (key) => (sort.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : undefined);

    const sortHeader = (key, label, align = "right") => (
        <StevenTableCell key={key} align={align} aria-sort={ariaSort(key)}>
            <TableSortLabel
                active={sort.key === key}
                direction={sort.key === key ? sort.dir : SORT_DEFAULT_DIR[key]}
                onClick={() => sortBy(key)}
                // Only the active column shows its arrow, so the table fits narrower screens.
                sx={{ "&:not(.Mui-active) .MuiTableSortLabel-icon": { display: "none" }, "&:hover": { color: "text.primary" } }}
            >
                {label}
            </TableSortLabel>
        </StevenTableCell>
    );

    const tiebreakText = hasGotwSeason(season)
        ? `Tied on points? It goes to more GOTW wins, then fewer 0/${perfectScoreFor(season)} weeks, then more ${perfectScoreFor(season)}/${perfectScoreFor(season)} weeks, then more winning weeks.`
        : `Tied on points? It goes to fewer 0/${perfectScoreFor(season)} weeks, then more ${perfectScoreFor(season)}/${perfectScoreFor(season)} weeks, then more winning weeks.`;

    const renderBody = () => {
        if (seasonsStatus === "error") return <StateMessage onRetry={() => setSeasonsAttempt((n) => n + 1)}>Couldn't load the seasons.</StateMessage>;
        if (seasonsStatus === "ready" && seasons.length === 0) return <StateMessage>Nobody's on the board yet. Check back after Week 1.</StateMessage>;
        if (boardStatus === "error") return <StateMessage onRetry={() => setBoardAttempt((n) => n + 1)}>Couldn't load the standings.</StateMessage>;
        if (season === null) {
            return (
                <Box aria-hidden="true">
                    {Array.from({ length: 8 }, (_, i) => (
                        <Box key={i} sx={{ display: "flex", alignItems: "center", gap: 2, px: 2, py: 1.5, borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                            <Skeleton variant="text" width={24} />
                            <Skeleton variant="text" sx={{ flex: 1 }} />
                            <Skeleton variant="text" width={40} />
                        </Box>
                    ))}
                </Box>
            );
        }
        if (rows.length === 0) return <StateMessage>Nobody's on the board yet. Check back after Week 1.</StateMessage>;

        return (
            <Box sx={{ opacity: busy ? 0.5 : 1, transition: "opacity 150ms ease-out" }} aria-busy={busy || undefined}>
                {/* Phones and tablets: a ranked list, everything visible without sideways scrolling. */}
                <Box sx={{ display: "block", [WIDE]: { display: "none" } }}>
                    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", px: 2, py: 0.5, bgcolor: "rgba(255,255,255,0.05)", borderBottom: "1px solid rgba(255,255,255,0.10)" }}>
                        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                            <Typography id="sort-label" component="span" sx={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "rgba(255,255,255,0.6)" }}>
                                Sort
                            </Typography>
                            <Select
                                variant="standard"
                                disableUnderline
                                value={sort.key}
                                onChange={(e) => setSort({ key: e.target.value, dir: SORT_DEFAULT_DIR[e.target.value] })}
                                inputProps={{ "aria-labelledby": "sort-label" }}
                                sx={{ fontSize: 13, fontWeight: 600, "& .MuiSelect-select": { py: 1, minHeight: 0 } }}
                            >
                                {sortOptions(season).map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
                            </Select>
                        </Box>
                        <Typography component="span" sx={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "rgba(255,255,255,0.6)" }}>
                            Points
                        </Typography>
                    </Box>
                    <Box component="ol" aria-label={`${season} standings`} sx={{ listStyle: "none", m: 0, p: 0 }}>
                        {rows.map((row) => {
                            const me = isMe(row);
                            return (
                                <Box
                                    component="li"
                                    key={row.username}
                                    aria-current={me ? "true" : undefined}
                                    sx={{
                                        position: "relative",
                                        display: "grid",
                                        gridTemplateColumns: "32px minmax(0,1fr) auto",
                                        columnGap: 1.5,
                                        alignItems: "center",
                                        px: 2,
                                        py: 1.25,
                                        minHeight: 56,
                                        bgcolor: me ? ME_TINT : "transparent",
                                        borderBottom: "1px solid rgba(255,255,255,0.05)",
                                        "&:last-of-type": { borderBottom: "none" },
                                        "&:active": { bgcolor: me ? ME_TINT : "rgba(255,255,255,0.04)" },
                                    }}
                                >
                                    <Box sx={{ display: "flex", justifyContent: "center", fontSize: 13, fontWeight: 700, color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
                                        <RankBadge row={row} isLast={row.rank === lastRank} />
                                    </Box>
                                    <Box sx={{ minWidth: 0 }}>
                                        <Box sx={{ display: "flex", alignItems: "center", fontSize: 15, minWidth: 0, "& > a": { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }}>
                                            <PlayerName row={row} isMe={me} stretch season={season} />
                                        </Box>
                                        <Typography component="div" sx={{ fontSize: 12, color: "text.secondary", fontVariantNumeric: "tabular-nums", mt: 0.25, lineHeight: 1.5 }}>
                                            {columns.map(({ key, phone }, i) => (
                                                <span key={key}>
                                                    {i > 0 && " · "}
                                                    <span style={{ whiteSpace: "nowrap" }}>{phone} <Stat row={row} column={key}>{row[key] ?? 0}</Stat></span>
                                                </span>
                                            ))}
                                            {row.clvTotal != null && (
                                                <span>
                                                    {" · "}
                                                    <span style={{ whiteSpace: "nowrap" }}>
                                                        CLV <Box component="span" sx={{ color: clvColor(row.clvTotal, CLV_TOTAL_MIN) }}>{formatClv(row.clvTotal, 1)}</Box>
                                                    </span>
                                                </span>
                                            )}
                                        </Typography>
                                    </Box>
                                    <Box sx={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                                        <Typography sx={{ fontSize: 16, fontWeight: 800, lineHeight: 1.2 }}>{formatPoints(row.score)}</Typography>
                                        <Typography sx={{ fontSize: 12, color: "text.secondary", lineHeight: 1.3 }}>
                                            <span className="visually-hidden">Record </span>{formatRecord(row.record)}
                                        </Typography>
                                    </Box>
                                </Box>
                            );
                        })}
                    </Box>
                </Box>

                {/* Desktop: the full table, sortable by any stat. */}
                <Box sx={{ display: "none", [WIDE]: { display: "block" } }}>
                    <StevenTableContainer sx={{ border: "none", borderRadius: 0, "& .MuiTableCell-root": { px: 1.5 } }}>
                        <StevenTable aria-label={`${season} standings`}>
                            <StevenTableHead>
                                <StevenTableRow>
                                    {sortHeader("rank", "#", "left")}
                                    <StevenTableCell>Name</StevenTableCell>
                                    {sortHeader("score", "Points")}
                                    <StevenTableCell align="right">Record</StevenTableCell>
                                    {columns.map(({ key, header }) => sortHeader(key, header))}
                                    {sortHeader("clvTotal", "CLV")}
                                    {sortHeader("clvAvg", "Avg CLV")}
                                </StevenTableRow>
                            </StevenTableHead>
                            <StevenTableBody>
                                {rows.map((row) => {
                                    const me = isMe(row);
                                    return (
                                        <StevenTableRow
                                            key={row.username}
                                            aria-current={me ? "true" : undefined}
                                            sx={me ? { "&.MuiTableRow-root, &.MuiTableRow-root:hover": { backgroundColor: ME_TINT }, "& td": { fontWeight: 700 } } : undefined}
                                        >
                                            <StevenTableCell sx={{ width: 48, color: "text.secondary", fontWeight: 700 }}>
                                                <RankBadge row={row} isLast={row.rank === lastRank} />
                                            </StevenTableCell>
                                            <StevenTableCell><PlayerName row={row} isMe={me} season={season} /></StevenTableCell>
                                            <StevenTableCell align="right" sx={{ fontSize: 15, fontWeight: 800 }}>{formatPoints(row.score)}</StevenTableCell>
                                            <StevenTableCell align="right" sx={{ color: "text.secondary" }}>{formatRecord(row.record)}</StevenTableCell>
                                            {columns.map(({ key }) => (
                                                <StevenTableCell key={key} align="right" sx={{ color: "text.secondary" }}>
                                                    <Stat row={row} column={key}>{row[key] ?? 0}</Stat>
                                                </StevenTableCell>
                                            ))}
                                            <StevenTableCell align="right" sx={{ color: clvColor(row.clvTotal, CLV_TOTAL_MIN) || "text.secondary" }}>
                                                {formatClv(row.clvTotal, 1)}
                                            </StevenTableCell>
                                            <StevenTableCell align="right" sx={{ color: clvColor(row.clvAvg, CLV_AVG_MIN) || "text.secondary" }}>
                                                {formatClv(row.clvAvg, 2)}
                                            </StevenTableCell>
                                        </StevenTableRow>
                                    );
                                })}
                            </StevenTableBody>
                        </StevenTable>
                    </StevenTableContainer>
                </Box>
            </Box>
        );
    };

    return (
        <Box sx={{ maxWidth: 1120, mx: "auto", px: 2, pt: 2, pb: 3 }}>
            <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 2, mb: 2 }}>
                <Typography variant="h5" component="h1" sx={{ fontWeight: 700 }}>Standings</Typography>
                {seasons.length > 0 && (
                    <>
                        <span id="season-label" className="visually-hidden">Season</span>
                        <StevenSelect
                            fullWidth={false}
                            size="small"
                            value={selectedSeason}
                            onChange={(e) => chooseSeason(e.target.value)}
                            options={seasons.map((s) => ({ value: s, label: s }))}
                            labelId="season-label"
                            renderValue={(v) => `${v} season`}
                            sx={{ minWidth: 140 }}
                        />
                    </>
                )}
            </Box>

            <Box sx={{ bgcolor: "background.paper", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 2, overflow: "hidden" }}>
                {renderBody()}
            </Box>

            {season !== null && rows.length > 0 && boardStatus !== "error" && (
                <Box sx={{ mt: 1.5, px: 0.5, fontSize: 12, color: "text.secondary", lineHeight: 1.6, maxWidth: "70ch" }}>
                    <Typography sx={{ fontSize: "inherit" }}>
                        {tiebreakText} A dotted underline marks the number that broke a tie.
                    </Typography>
                    {clv.season === season && clv.failed ? (
                        <Typography sx={{ fontSize: "inherit", mt: 0.5 }}>CLV couldn't load right now, so those numbers are blank.</Typography>
                    ) : (
                        <>
                            <ButtonBase
                                onClick={() => setShowClvHelp((v) => !v)}
                                aria-expanded={showClvHelp}
                                aria-controls="clv-help"
                                sx={{
                                    font: "inherit", color: "text.secondary", textDecoration: "underline", textUnderlineOffset: "3px",
                                    minHeight: 32, "&:hover": { color: "text.primary" },
                                    "&.Mui-focusVisible": { outline: `2px solid ${colors.primary}`, outlineOffset: 2, borderRadius: 0.5 },
                                }}
                            >
                                What's CLV?
                            </ButtonBase>
                            <Collapse in={showClvHelp}>
                                <Typography id="clv-help" sx={{ fontSize: "inherit" }}>
                                    Closing line value: how many points better your line was than where it closed. Plus means you beat the market, even on a pick that lost. Total adds it up across your spread and total picks; Avg is per pick.
                                </Typography>
                            </Collapse>
                        </>
                    )}
                </Box>
            )}
        </Box>
    );
};

export default Standings;
