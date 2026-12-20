import { useEffect, useRef, useState } from "react";
import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import Skeleton from "@mui/material/Skeleton";
import Dialog from "@mui/material/Dialog";
import DialogTitle from "@mui/material/DialogTitle";
import DialogContent from "@mui/material/DialogContent";
import DialogActions from "@mui/material/DialogActions";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemText from "@mui/material/ListItemText";
import Button from "@mui/material/Button";
import MuiLink from "@mui/material/Link";
import { BsArrowDown, BsArrowUp, BsLockFill } from "react-icons/bs";
import StevenGameInfo from "../StevenGameInfo";
import StevenButton from "../Common/StevenButton";
import { MOBILE_TAB_BAR_HEIGHT } from "../MobileTabBar";
import ResultIcon from "../Common/ResultIcon";
import GamePicksDropdown from "../GamePicksDropdown";
import { colors } from "../../theme";
import { getPickChanges, PICK_TYPES, pickTypeLabel } from "../../utils/pickChanges";
import { clearStagedPicks, loadStagedPicks, mergeStagedPicks, saveStagedPicks } from "../../utils/stagedPicks";
import { getGotwGameId, orderGameEntries } from "../../utils/gameOrder";
import { describeLiveMargin, liveMargin } from "../../utils/liveCover";
import gameService from "../../services/gameService";
import pickService from "../../services/pickService";
import apiClient from "../../services/apiClient";
import publicBettingService from "../../services/publicBettingService";
import featureAccessService from "../../services/featureAccessService";
import userService from "../../services/userService";

// Formats a numeric spread/total value with a leading "+" for positives,
// matching how spreads are displayed elsewhere (e.g. StevenGameInfo).
const formatLineValue = (val) => {
    const n = parseFloat(val);
    if (isNaN(n)) return val;
    return n > 0 ? `+${n}` : `${n}`;
};

const MINUTE = 60 * 1000;
const COUNTDOWN_WINDOW = 2 * 60 * MINUTE;  // show "Locks in" this close to kickoff
const URGENT_WINDOW = 60 * MINUTE;         // emphasize it inside the last hour
const SCORES_STALE_AFTER = 3 * MINUTE;     // scores poll every minute

// "23m", "1h 5m", "2h".
const formatDuration = (ms) => {
    const minutes = Math.max(1, Math.ceil(ms / MINUTE));
    if (minutes < 60) return `${minutes}m`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? `${h}h ${m}m` : `${h}h`;
};

const formatAgo = (ms) => (ms < MINUTE ? "just now" : `${Math.floor(ms / MINUTE)}m ago`);

const StevenGameList = ({ tempPicks,
    setMessage,
    gameStarted,
    setTempPicks,
    setError,
    user,
    donationAmount,
    selectedPicks,
    setSelectedPicks,
    getCommenceTimeByGameId,
    games,
    setGames,
    setPicksLoaded = () => {},
}) => {
    const [selectedGameId, setSelectedGameId] = useState()
    const [selectedGame, setSelectedGame] = useState(null)
    const [showStevenInfo, setShowStevenInfo] = useState(false)
    const [showConfirm, setShowConfirm] = useState(false)
    const [records, setRecords] = useState({})
    const [liveScores, setLiveScores] = useState({})
    const [publicBetting, setPublicBetting] = useState([])
    const [publicBettingThreshold, setPublicBettingThreshold] = useState(null)
    const [allPicks, setAllPicks] = useState([])
    const [displayNames, setDisplayNames] = useState({})
    const [submitting, setSubmitting] = useState(false)
    const [stagedHydrated, setStagedHydrated] = useState(false)
    const [showFinals, setShowFinals] = useState(false)
    const [gamesStatus, setGamesStatus] = useState("loading")  // loading | ready | error
    const [liveScoresUpdatedAt, setLiveScoresUpdatedAt] = useState(null)
    const [now, setNow] = useState(() => Date.now())
    const mountedRef = useRef(true)
    const gamesLoadedRef = useRef(false)
    const isAdmin = user?.email?.toLowerCase() === "giulian.trabucco@gmail.com";
    const canViewPublicBetting = isAdmin || (publicBettingThreshold != null && donationAmount >= publicBettingThreshold);

    useEffect(() => {
        featureAccessService.getSettings()
            .then(s => setPublicBettingThreshold(s?.publicBettingThreshold ?? null))
            .catch(() => { });
    }, []);

    const fetchLiveScores = async () => {
        try {
            const res = await gameService.getLiveScores();
            const scoreMap = {};
            for (const game of (res.data?.games ?? [])) {
                // Key by team names so it works regardless of gameId format
                scoreMap[`${game.away_team}@${game.home_team}`] = game;
            }
            setLiveScores(scoreMap);
            setLiveScoresUpdatedAt(Date.now());
        } catch (_) { }
    };

    // Everyone's picks this week, for the per-game "who's on this game" dropdown.
    const fetchAllPicks = async () => {
        try {
            const res = await pickService.getWeeklyPicks();
            setAllPicks(Array.isArray(res.data) ? res.data : []);
        } catch (_) { }
    };

    const fetchDisplayNames = async () => {
        try {
            const res = await userService.getAllUsers();
            const names = {};
            for (const u of res?.data || []) {
                if (u.displayName) names[u.username] = u.displayName;
            }
            setDisplayNames(names);
        } catch (_) { }
    };

    const nameFor = (username) => displayNames[username] || (username || "").split("@")[0];

    const fetchRecords = async () => {
        try {
            const res = await apiClient.get("/api/records");
            setRecords(res.data || {});
        } catch (_) { }
    };
    // A failed background refresh keeps the last lines on screen; only a
    // failed first load shows the error state.
    const fetchGames = async () => {
        try {
            const response = await gameService.getGames();
            const data = Array.isArray(response.data) ? response.data : [];
            setGames(data);
            gamesLoadedRef.current = true;
            setGamesStatus("ready");
            return data;
        } catch (error) {
            if (!gamesLoadedRef.current) setGamesStatus("error");
            return null;
        }
    };

    // Once this week's games and saved picks are in, bring back any picks
    // staged before the tab was closed or evicted.
    const loadAndRestore = async () => {
        setGamesStatus(gamesLoadedRef.current ? "ready" : "loading");
        const [gamesData, saved] = await Promise.all([fetchGames(), fetchPicks()]);
        if (!mountedRef.current || !gamesData || !saved) return;
        const restored = mergeStagedPicks({
            stored: loadStagedPicks(user.name),
            saved,
            games: gamesData,
            gameStarted,
        });
        if (restored) {
            const n = getPickChanges(saved, restored).count;
            setTempPicks(restored);
            setMessage(n === 1
                ? "Found a change you never submitted. It doesn't count until you hit Submit."
                : `Found ${n} changes you never submitted. They don't count until you hit Submit.`);
        } else {
            clearStagedPicks(user.name);
        }
        setStagedHydrated(true);
    };

    useEffect(() => {
        mountedRef.current = true;
        loadAndRestore();
        fetchRecords();
        fetchLiveScores();
        fetchAllPicks();
        fetchDisplayNames();

        // Refresh lines every 2 minutes (hits your own DB, not ESPN directly)
        const gamesInterval = setInterval(fetchGames, 2 * 60 * 1000);
        // Keeps lock countdowns and "updated Xm ago" current.
        const clock = setInterval(() => setNow(Date.now()), 30 * 1000);
        return () => {
            mountedRef.current = false;
            clearInterval(gamesInterval);
            clearInterval(clock);
        };
    }, [])

    // Mirror staged changes to localStorage so they survive a tab eviction.
    useEffect(() => {
        if (!stagedHydrated) return;
        if (getPickChanges(selectedPicks, tempPicks).count > 0) {
            saveStagedPicks(user.name, tempPicks);
        } else {
            clearStagedPicks(user.name);
        }
    }, [stagedHydrated, selectedPicks, tempPicks, user?.name]);

    // Only poll live scores when games are actively in progress (started within last 4 hours)
    useEffect(() => {
        const anyInProgress = (games || []).some(g => {
            const start = new Date(g.commence_time);
            const now = new Date();
            return start <= now && (now - start) < 4 * 60 * 60 * 1000;
        });
        if (!anyInProgress) return;
        const liveScoresInterval = setInterval(() => {
            fetchLiveScores();
            fetchAllPicks();
        }, 60 * 1000);
        return () => clearInterval(liveScoresInterval);
    }, [games]);

    // Public betting consensus — admin-only, or any donor who meets the
    // configured threshold (not just Sunday games — fetch one request per
    // distinct ET game date present in the week's slate).
    useEffect(() => {
        if (!canViewPublicBetting || !games?.length) return;
        const dates = [...new Set(games.map(g =>
            new Date(g.commence_time).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
        ))];
        let cancelled = false;
        Promise.all(dates.map(d => publicBettingService.getConsensus(d)))
            .then(results => {
                if (cancelled) return;
                setPublicBetting(results.flat());
            })
            .catch(() => { });
        return () => { cancelled = true; };
    }, [canViewPublicBetting, games]);

    const fetchPicks = async () => {
        try {
            const response = await pickService.getWeeklyPicks(user.name);

            if (response.data != null) {
                setSelectedPicks(response.data);
                setTempPicks(response.data);
            }
            return response.data ?? [];
        } catch (error) {
            setError("Couldn't load your picks. Refresh to try again.");
            return null;
        } finally {
            setPicksLoaded(true);
        }
    };

    const submitPicks = async () => {
        if (submitting) return;
        setSubmitting(true);
        const { additions, removals } = getPickChanges(selectedPicks, tempPicks);
        const username = user.name;
        try {
            for (const pick of removals) {
                await pickService.removePick({ username, pickType: pick.type, gameId: pick.gameId, text: pick.text });
            }
            for (const { gameId, homeTeam, awayTeam, type, value, text } of additions) {
                await pickService.submitPick({ username, homeTeam, awayTeam, type, gameId, value, text });
            }
            await fetchPicks();
            fetchAllPicks();
            setShowConfirm(false);
            setMessage("Picks are in. Good luck, you'll need it.");
        } catch (error) {
            setShowConfirm(false);
            const reason = error?.response?.data?.error;
            setError(reason
                ? `${reason}. Anything that didn't save is still marked in My Picks.`
                : "Couldn't save all your picks. Anything that didn't save is still marked in My Picks. Try again.");
            // Re-sync what the server did save, but keep the staged picks so the
            // rest stay pending instead of silently disappearing.
            try {
                const res = await pickService.getWeeklyPicks(username);
                if (res.data != null) setSelectedPicks(res.data);
            } catch (_) { }
        } finally {
            setSubmitting(false);
        }
    }

    const isOpposite = (type) => {
        switch (type) {
            case "dog":
                return "favorite"
            case "favorite":
                return "dog"
            case "over":
                return "under"
            case "under":
                return "over"
            default:
                return false
        }
    }

    const updatePick = (gameId, homeTeam, awayTeam, type, value, text, commenceTime) => {
        if (gameStarted(commenceTime)) {
            setError("Too late. That game already kicked off.");
            return;
        }

        const existingPick = tempPicks.find(pick => pick.type === type);
        if (existingPick) {
            const existingPickCommenceTime = getCommenceTimeByGameId(existingPick.gameId);
            if (existingPickCommenceTime && gameStarted(existingPickCommenceTime)) {
                setError(`Your ${pickTypeLabel(type).toLowerCase()} is riding on a game that already kicked off, so it's locked.`);
                return;
            }
        }

        if (type === "gotw") {
            setTempPicks(prevState => {
                const existingIndex = prevState.findIndex(pick => pick.type === "gotw");
                if (existingIndex !== -1 && prevState[existingIndex].text === text) {
                    return prevState.filter((_, i) => i !== existingIndex);
                }
                if (existingIndex !== -1) {
                    const newState = [...prevState];
                    newState[existingIndex] = { gameId, homeTeam, awayTeam, type, value, text };
                    return newState;
                }
                return [...prevState, { gameId, homeTeam, awayTeam, type, value, text }];
            });
            return;
        }

        const oppositePick = tempPicks.find(pick =>
            pick.type === isOpposite(type) &&
            pick.gameId === gameId
        )
        if (oppositePick) {
            setTempPicks(prevState => {
                // Remove the opposite pick and upsert the new pick in one update
                const withoutOpposite = prevState.filter(
                    pick => !(pick.type === isOpposite(type) && pick.gameId === gameId)
                );
                const existingIndex = withoutOpposite.findIndex(pick => pick.type === type);
                if (existingIndex !== -1) {
                    const newState = [...withoutOpposite];
                    newState[existingIndex] = { gameId, homeTeam, awayTeam, type, value, text };
                    return newState;
                }
                return [...withoutOpposite, { gameId, homeTeam, awayTeam, type, value, text }];
            });
            return;
        }

        setTempPicks(prevState => {
            const existingIndex = prevState.findIndex(
                pick => pick.type === type
            );

            if (existingIndex !== -1 && prevState[existingIndex].gameId === gameId) {
                const newState = [...prevState];
                newState.splice(existingIndex, 1);
                return newState;
            }

            if (existingIndex !== -1) {
                const newState = [...prevState];
                newState[existingIndex] = { gameId, homeTeam, awayTeam, type, value, text };
                return newState;
            }

            return [...prevState, { gameId, homeTeam, awayTeam, type, value, text }];
        });
    };
    const gotwGameId = getGotwGameId(games);

    // A game is final once ESPN says so; without score data, assume it's over
    // four hours after kickoff.
    const isFinal = (game) => {
        const score = liveScores[`${game.away_team}@${game.home_team}`];
        if (score && typeof score.is_completed === "boolean") return score.is_completed;
        return Date.now() - new Date(game.commence_time) > 4 * 60 * 60 * 1000;
    };
    const { visible: gameEntries, collapsed: collapsedEntries } = orderGameEntries({
        games,
        gotwGameId,
        pickedGameIds: new Set(tempPicks.map(p => p.gameId)),
        gameStarted,
        isFinal,
    });

    const pendingCount = getPickChanges(selectedPicks, tempPicks).count;
    const pickedCount = tempPicks.length;
    const missingCount = PICK_TYPES.length - pickedCount;
    // Nothing to submit and nothing left to pick: no need for the Submit bar.
    const showSubmitBar = gamesStatus === "ready" &&
        (pendingCount > 0 || games.some(g => !gameStarted(g.commence_time)));

    const renderGameCard = ({ game, isGotw }) => {
        let home_team = game["home_team"];
        let away_team = game["away_team"];
        let home_spread = game["home_spread"]
        let away_spread = game["away_spread"]

        let home_team_name = home_team.split(" ").pop()
        let away_team_name = away_team.split(" ").pop()

        let home_logo = `logos/${home_team_name}.png`;
        let away_logo = `logos/${away_team_name}.png`;

        let over = game["over"]
        let under = game["under"]
        let commenceTime = game["commence_time"]
        let home_spread_num = +home_spread
        let away_spread_num = +away_spread
        let favorite = home_spread_num > away_spread_num ? away_team + " " + away_spread_num : home_team + " " + home_spread_num
        let underdog = home_spread_num > away_spread_num ? home_team + " +" + home_spread_num : away_team + " +" + away_spread_num
        let favorite_spread = home_spread_num > away_spread_num ? away_spread_num : home_spread_num
        let underdog_spread = home_spread_num > away_spread_num ? home_spread_num : away_spread_num

        const gameIdStr = game["gameId"];
        const away_picked = Array.isArray(tempPicks)
            ? isGotw
                ? tempPicks.find(obj => obj.type === "gotw" && !obj.text.includes("Over") && !obj.text.includes("Under") && obj.text.includes(away_team_name))
                : tempPicks.find(obj => (obj.gameId === gameIdStr || (obj.text?.includes(away_team) && obj.text?.includes(home_team))) && obj.type === "dog" && obj.text.includes(away_team_name)) ||
                tempPicks.find(obj => (obj.gameId === gameIdStr || (obj.text?.includes(away_team) && obj.text?.includes(home_team))) && obj.type === "favorite" && obj.text.includes(away_team_name))
            : null;
        const home_picked = Array.isArray(tempPicks)
            ? isGotw
                ? tempPicks.find(obj => obj.type === "gotw" && !obj.text.includes("Over") && !obj.text.includes("Under") && obj.text.includes(home_team_name))
                : tempPicks.find(obj => (obj.gameId === gameIdStr || (obj.text?.includes(away_team) && obj.text?.includes(home_team))) && obj.type === "dog" && obj.text.includes(home_team_name)) ||
                tempPicks.find(obj => (obj.gameId === gameIdStr || (obj.text?.includes(away_team) && obj.text?.includes(home_team))) && obj.type === "favorite" && obj.text.includes(home_team_name))
            : null;
        const over_picked = Array.isArray(tempPicks)
            ? tempPicks.find(obj => obj.type === "over" && obj.text?.includes(home_team) && obj.text?.includes(away_team))
            : null;
        const under_picked = Array.isArray(tempPicks)
            ? tempPicks.find(obj => obj.type === "under" && obj.text?.includes(home_team) && obj.text?.includes(away_team))
            : null;

        const dateObj = new Date(commenceTime);
        const isLocked = gameStarted(commenceTime);
        const liveScore = liveScores[`${away_team}@${home_team}`];
        const hasScore = liveScore && liveScore.state !== 'pre';
        const isCompleted = liveScore?.is_completed ?? false;

        const getTeamPickClass = (pick) => {
            if (!pick) return "";
            if (isCompleted) {
                if (pick.result === 1) return "pick-win";
                if (pick.result === -1) return "pick-loss";
                if (pick.result === 0) return "pick-push";
            }
            return isGotw ? "gotw-picked" : "picked";
        };

        const getTotalPickClass = (pick) => {
            if (!pick) return null;
            if (isCompleted) {
                if (pick.result === 1) return "total-win";
                if (pick.result === -1) return "total-loss";
                if (pick.result === 0) return "total-push";
            }
            return isGotw ? "gotw-total-picked" : "total-picked";
        };

        // Win/loss/push icon so graded picks aren't shown by color alone.
        const resultBadge = (pick, style) => isCompleted && pick
            ? <ResultIcon result={pick.result} size={16} style={{ position: "absolute", ...style }} />
            : null;
        const totalResultBadgeStyle = { top: -6, right: -6, backgroundColor: "#1e1e1e", borderRadius: "50%" };

        const awayPickClass = getTeamPickClass(away_picked);
        const homePickClass = getTeamPickClass(home_picked);

        const gotwOver = isGotw ? tempPicks.find(obj => obj.type === "gotw" && obj.text.includes("Over")) : null;
        const gotwUnder = isGotw ? tempPicks.find(obj => obj.type === "gotw" && obj.text.includes("Under")) : null;
        const overPickForClass = isGotw ? gotwOver : over_picked;
        const underPickForClass = isGotw ? gotwUnder : under_picked;
        const overPickClass = getTotalPickClass(overPickForClass);
        const underPickClass = getTotalPickClass(underPickForClass);

        // Detect when a stored pick's locked-in line no longer matches the
        // game's current line (odds moved since the pick was made).
        const lineHasMoved = (pick, currentValue) => {
            if (!pick) return false;
            const picked = parseFloat(pick.value);
            const current = parseFloat(currentValue);
            return !isNaN(picked) && !isNaN(current) && picked !== current;
        };
        const awayLineMoved = lineHasMoved(away_picked, away_spread_num);
        const homeLineMoved = lineHasMoved(home_picked, home_spread_num);
        const overLineMoved = lineHasMoved(overPickForClass, over);
        const underLineMoved = lineHasMoved(underPickForClass, under);

        const cardId = `${isGotw ? "gotw-" : ""}${gameIdStr}`;

        // While the game is on, a picked option shows how it stands right now.
        const isLive = hasScore && !isCompleted;
        const liveCover = (side, pick) => {
            if (!isLive || !pick) return null;
            const margin = liveMargin(side, pick.value, liveScore);
            return margin == null ? null : { sign: Math.sign(margin), text: describeLiveMargin(margin) };
        };
        const awayCover = liveCover("away", away_picked);
        const homeCover = liveCover("home", home_picked);
        const totalCover = liveCover("over", overPickForClass) ?? liveCover("under", underPickForClass);
        const totalCoverLabel = overPickForClass ? "Over" : "Under";
        const coverClass = (cover) => cover ? `live-cover-${cover.sign > 0 ? "up" : cover.sign < 0 ? "down" : "push"}` : "";

        const msToKickoff = new Date(commenceTime).getTime() - now;
        const showCountdown = !isLocked && msToKickoff <= COUNTDOWN_WINDOW;
        const scoresAge = liveScoresUpdatedAt ? now - liveScoresUpdatedAt : null;
        const scoresStale = isLive && scoresAge != null && scoresAge > SCORES_STALE_AFTER;
        const gotwSuffix = isGotw ? ", Game of the Week" : "";

        // Real buttons so picks work from a keyboard and read correctly to a
        // screen reader; aria-pressed carries the picked state.
        const renderTeamButton = ({ side, team, logo, spread, pick, pickClass, lineMoved, cover, type, value, text }) => {
            const noteId = `${cardId}-${side}-moved`;
            const coverId = `${cardId}-${side}-cover`;
            const describedBy = [lineMoved && noteId, cover && coverId].filter(Boolean).join(" ") || undefined;
            return (
                <button
                    type="button"
                    className={`team-container ${pickClass} ${coverClass(cover)}`}
                    aria-pressed={!!pick}
                    aria-label={`${team} ${formatLineValue(spread)}, ${pickTypeLabel(type)}`}
                    aria-describedby={describedBy}
                    disabled={isLocked}
                    onClick={() => updatePick(game["gameId"], home_team, away_team, type, value, text, commenceTime)}
                >
                    {resultBadge(pick, { top: 8, right: 10 })}
                    <img src={logo} alt="" className="logo" />
                    <span className="team-record">{records[team] ?? ""}</span>
                    <span className="team-name">{team}</span>
                    <b>{formatLineValue(spread)}</b>
                    {cover && <span id={coverId} className="live-cover">{cover.text}</span>}
                    {lineMoved && (
                        <span id={noteId} className="line-moved-note" title={`Line moved since you picked ${formatLineValue(pick.value)} — current line is ${formatLineValue(spread)}`}>
                            Line moved · you have {formatLineValue(pick.value)}
                        </span>
                    )}
                </button>
            );
        };

        const renderTotalButton = ({ kind, line, pick, pickClass }) => {
            const label = kind === "over" ? "Over" : "Under";
            const Arrow = kind === "over" ? BsArrowUp : BsArrowDown;
            const movedNoteVisible = (kind === "over" ? overLineMoved : underLineMoved);
            return (
                <button
                    type="button"
                    className={`total-btn ${pickClass ?? ""}`}
                    aria-pressed={!!pick}
                    aria-label={`${label} ${line}${gotwSuffix}`}
                    aria-describedby={[movedNoteVisible && `${cardId}-total-moved`, pick && totalCover && `${cardId}-total-cover`].filter(Boolean).join(" ") || undefined}
                    disabled={isLocked}
                    onClick={() => updatePick(game["gameId"], home_team, away_team, isGotw ? "gotw" : kind, line, `${home_team} ${away_team} ${label} ${line}`, commenceTime)}
                >
                    {resultBadge(pick, totalResultBadgeStyle)}
                    <Arrow aria-hidden="true" size={16} />
                    <span>{label}</span>
                </button>
            );
        };
        return (
            <Paper
                key={isGotw ? `gotw-${game["gameId"]}` : game["gameId"]}
                id={isGotw ? "gotw-card" : undefined}
                data-open={!isLocked}
                className={isLocked ? "locked-card" : undefined}
                sx={{
                    mb: 2.5,
                    scrollMarginTop: 80,
                    ...(isGotw && {
                        border: `2px solid ${colors.gold}`,
                        boxShadow: "0 2px 16px rgba(212, 175, 55, 0.35)",
                    })
                }}
                elevation={isGotw ? 4 : 2}
            >
                {isGotw && (
                    <Box sx={{
                        background: `linear-gradient(90deg, #9a7c0a 0%, ${colors.gold} 40%, #F5CB5C 70%, ${colors.gold} 100%)`,
                        color: "#3d2b00",
                        px: 1.5,
                        py: 0.75,
                        borderRadius: "2px 2px 0 0",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 0.5,
                    }}>
                        <Typography variant="caption" fontWeight="bold" sx={{ fontSize: "0.8rem", letterSpacing: "0.04em" }}>
                            GAME OF THE WEEK
                        </Typography>
                    </Box>
                )}
                <Box sx={{ display: "flex", justifyContent: "space-between", px: 1.5, pt: 1.5 }}>
                    <Typography variant="body2" fontWeight="bold">
                        {hasScore
                            ? (liveScore.is_completed ? "Final" : liveScore.status_short_detail)
                            : `${dateObj.toLocaleDateString('en-US', { weekday: 'short' })}, ${dateObj.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}`}
                    </Typography>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
                        {showCountdown && (
                            <Typography
                                variant="body2"
                                sx={{
                                    fontSize: "0.8rem",
                                    fontWeight: msToKickoff <= URGENT_WINDOW ? 700 : 500,
                                    color: msToKickoff <= URGENT_WINDOW ? colors.lineMoved : "text.secondary",
                                    fontVariantNumeric: "tabular-nums",
                                }}
                            >
                                Locks in {formatDuration(msToKickoff)}
                            </Typography>
                        )}
                        {isLocked && (
                            <Typography
                                variant="body2"
                                sx={{ fontSize: "0.75rem", fontWeight: 600, color: "text.disabled", display: "flex", alignItems: "center", gap: 0.5 }}
                            >
                                <BsLockFill aria-hidden="true" /> Locked
                            </Typography>
                        )}
                        <MuiLink
                            component="button"
                            type="button"
                            variant="body2"
                            underline="always"
                            color="text.secondary"
                            onClick={() => {
                                setShowStevenInfo(true);
                                setSelectedGameId(game["gameId"]);
                                setSelectedGame({ home: home_team, away: away_team, homeSpread: home_spread, awaySpread: away_spread, over });
                            }}
                            sx={{ fontSize: "0.9rem", px: 1, py: 1.25, my: -1.25, mr: -1 }}
                        >
                            Game Info
                        </MuiLink>
                    </Box>
                </Box>
                {hasScore && (() => {
                    const awayLs = liveScore.away_linescores || [];
                    const homeLs = liveScore.home_linescores || [];
                    const maxPeriod = Math.max(4, ...[...awayLs, ...homeLs].map(q => q.period));
                    const periods = Array.from({ length: maxPeriod }, (_, i) => i + 1);
                    const colLabel = (p) => p <= 4 ? `Q${p}` : `OT${p - 4}`;
                    const getVal = (ls, p) => { const q = ls.find(x => x.period === p); return q ? q.displayValue : '-'; };
                    const cellSx = { fontSize: "0.75rem", textAlign: "center", px: 0.75, py: 0.25, minWidth: 28 };
                    const headerSx = { ...cellSx, color: "text.secondary", fontWeight: 600 };
                    const totalSx = { ...cellSx, fontWeight: 700, fontSize: "0.8rem", borderLeft: "1px solid rgba(255,255,255,0.12)" };
                    const nameSx = { fontSize: "0.75rem", fontWeight: 600, textAlign: "left", pr: 1, minWidth: 32 };
                    return (
                        <Box sx={{ overflowX: "auto", px: 1.5, pt: 1.5, pb: 0.5 }}>
                            <Box component="table" sx={{ width: "100%", borderCollapse: "collapse", opacity: scoresStale ? 0.6 : 1, transition: "opacity 0.3s" }}>
                                <Box component="thead">
                                    <Box component="tr">
                                        <Box component="th" sx={nameSx} />
                                        {periods.map(p => (
                                            <Box component="th" key={p} sx={headerSx}>{colLabel(p)}</Box>
                                        ))}
                                        <Box component="th" sx={{ ...headerSx, borderLeft: "1px solid rgba(255,255,255,0.12)", fontWeight: 700 }}>T</Box>
                                    </Box>
                                </Box>
                                <Box component="tbody">
                                    {[
                                        { label: away_team_name, ls: awayLs, total: liveScore.away_score },
                                        { label: home_team_name, ls: homeLs, total: liveScore.home_score },
                                    ].map(({ label, ls, total }) => (
                                        <Box component="tr" key={label}>
                                            <Box component="td" sx={nameSx}>{label}</Box>
                                            {periods.map(p => (
                                                <Box component="td" key={p} sx={cellSx}>{getVal(ls, p)}</Box>
                                            ))}
                                            <Box component="td" sx={totalSx}>{total ?? '-'}</Box>
                                        </Box>
                                    ))}
                                </Box>
                            </Box>
                            {isLive && scoresAge != null && (
                                <Typography
                                    sx={{
                                        fontSize: "0.7rem",
                                        textAlign: "right",
                                        pt: 0.5,
                                        color: scoresStale ? colors.lineMoved : "text.secondary",
                                        fontWeight: scoresStale ? 600 : 400,
                                    }}
                                >
                                    {scoresStale ? `Scores may be behind · updated ${formatAgo(scoresAge)}` : `Updated ${formatAgo(scoresAge)}`}
                                </Typography>
                            )}
                        </Box>
                    );
                })()}
                <div className="pick-row">
                    {renderTeamButton({
                        side: "away",
                        team: away_team,
                        logo: away_logo,
                        spread: away_spread_num,
                        pick: away_picked,
                        pickClass: awayPickClass,
                        lineMoved: awayLineMoved,
                        cover: awayCover,
                        type: isGotw ? "gotw" : (away_spread_num > 0 ? "dog" : "favorite"),
                        value: away_spread_num > 0 ? underdog_spread : favorite_spread,
                        text: away_spread_num > 0 ? underdog : favorite,
                    })}
                    {renderTeamButton({
                        side: "home",
                        team: home_team,
                        logo: home_logo,
                        spread: home_spread_num,
                        pick: home_picked,
                        pickClass: homePickClass,
                        lineMoved: homeLineMoved,
                        cover: homeCover,
                        type: isGotw ? "gotw" : (away_spread_num > 0 ? "favorite" : "dog"),
                        value: away_spread_num > 0 ? favorite_spread : underdog_spread,
                        text: away_spread_num > 0 ? favorite : underdog,
                    })}
                    <div className="icon-text-container">
                        {renderTotalButton({ kind: "over", line: over, pick: overPickForClass, pickClass: overPickClass })}
                        <div className="over-text"><b>{over}</b></div>
                        {renderTotalButton({ kind: "under", line: under, pick: underPickForClass, pickClass: underPickClass })}
                        {totalCover && (
                            <span id={`${cardId}-total-cover`} className={`live-cover ${coverClass(totalCover)}`}>
                                {totalCoverLabel} · {totalCover.text.charAt(0).toLowerCase() + totalCover.text.slice(1)}
                            </span>
                        )}
                        {(overLineMoved || underLineMoved) && (
                            <div
                                id={`${cardId}-total-moved`}
                                className="line-moved-note"
                                title={`Line moved since you picked ${formatLineValue(overLineMoved ? overPickForClass.value : underPickForClass.value)} — current total is ${formatLineValue(overLineMoved ? over : under)}`}
                            >
                                Line moved · you have {formatLineValue(overLineMoved ? overPickForClass.value : underPickForClass.value)}
                            </div>
                        )}
                    </div>
                </div>
                {isLocked && (
                    <GamePicksDropdown
                        picks={allPicks.filter(p =>
                            (isGotw ? p.type === "gotw" : p.type !== "gotw") &&
                            (p.gameId === gameIdStr || (p.text?.includes(home_team) && p.text?.includes(away_team)))
                        )}
                        homeTeam={home_team}
                        awayTeam={away_team}
                        isCompleted={isCompleted}
                        liveScore={hasScore ? liveScore : null}
                        nameFor={nameFor}
                        currentUser={user?.name}
                    />
                )}
            </Paper>
        );
    };

    return (
        <>
            <StevenGameInfo
                showStevenInfo={showStevenInfo}
                selectedGameId={selectedGameId}
                setShowStevenInfo={setShowStevenInfo}
                homeTeam={selectedGame?.home}
                awayTeam={selectedGame?.away}
                homeSpread={selectedGame?.homeSpread}
                awaySpread={selectedGame?.awaySpread}
                over={selectedGame?.over}
                canViewPublicBetting={canViewPublicBetting}
                publicBetting={publicBetting}
            />

            {/* Confirmation Modal */}
            <Dialog open={showConfirm} onClose={() => setShowConfirm(false)} maxWidth="xs" fullWidth>
                <DialogTitle sx={{ fontWeight: 700 }}>Submit these picks?</DialogTitle>
                <DialogContent dividers>
                    {missingCount > 0 && (
                        <Typography sx={{ fontSize: 14, color: colors.lineMoved, fontWeight: 600, mb: 1 }}>
                            You're submitting {pickedCount} of 5. Every missing pick is −1, so don't leave points on the table.
                        </Typography>
                    )}
                    <List disablePadding>
                            {PICK_TYPES.map((type) => {
                                    const pick = tempPicks.find(p => p.type === type);
                                    const isTotal = type === "over" || type === "under" ||
                                        (type === "gotw" && pick?.text?.includes("Over") || type === "gotw" && pick?.text?.includes("Under"));
                                    const homeLogoName = pick ? `logos/${pick.homeTeam?.split(" ").pop()}.png` : null;
                                    const awayLogoName = pick ? `logos/${pick.awayTeam?.split(" ").pop()}.png` : null;
                                    // For spread picks, determine which team was picked from the text
                                    const pickedTeamLogo = pick && !isTotal
                                        ? (() => {
                                            const homeLast = pick.homeTeam?.split(" ").pop();
                                            const awayLast = pick.awayTeam?.split(" ").pop();
                                            if (pick.text?.includes(pick.homeTeam)) return `logos/${homeLast}.png`;
                                            if (pick.text?.includes(pick.awayTeam)) return `logos/${awayLast}.png`;
                                            return null;
                                        })()
                                        : null;
                                    return (
                                        <ListItem key={type} disablePadding sx={{ py: 0.75, gap: 1.5, alignItems: "center" }}>
                                            <Box sx={{ width: 64, flexShrink: 0, display: "flex", gap: 0.5, justifyContent: "center", alignItems: "center" }}>
                                                {pick && isTotal ? (
                                                    <>
                                                        <img src={awayLogoName} alt="" width={28} height={28} style={{ objectFit: "contain" }} />
                                                        <img src={homeLogoName} alt="" width={28} height={28} style={{ objectFit: "contain" }} />
                                                    </>
                                                ) : pick && pickedTeamLogo ? (
                                                    <img src={pickedTeamLogo} alt="" width={32} height={32} style={{ objectFit: "contain" }} />
                                                ) : null}
                                            </Box>
                                            <ListItemText
                                                primary={pickTypeLabel(type)}
                                                secondary={pick ? pick.text : <span style={{ color: colors.lineMoved, fontWeight: 600 }}>No pick (counts as −1)</span>}
                                                primaryTypographyProps={{ fontWeight: 600, fontSize: 14 }}
                                                secondaryTypographyProps={{ fontSize: 13 }}
                                            />
                                        </ListItem>
                                    );
                                })}
                    </List>
                </DialogContent>
                <DialogActions sx={{ gap: 1, px: 2, pb: 2 }}>
                    <StevenButton onClick={() => setShowConfirm(false)} disabled={submitting} sx={{ color: "gray", borderColor: "gray" }} variant="outlined">Cancel</StevenButton>
                    <StevenButton onClick={submitPicks} disabled={submitting}>
                        {submitting ? "Saving…" : missingCount > 0 ? `Submit ${pickedCount} of 5` : "Confirm"}
                    </StevenButton>
                </DialogActions>
            </Dialog>

            <Box id="game-picks-form" sx={{ maxWidth: 600, mx: "auto" }} aria-busy={gamesStatus === "loading"}>
                {gamesStatus === "loading" && [0, 1, 2].map(i => (
                    <Paper key={i} elevation={2} aria-hidden="true" sx={{ mb: 2.5, p: 1.5 }}>
                        <Skeleton variant="text" width={110} />
                        <Box sx={{ display: "flex", gap: 2, mt: 1 }}>
                            <Skeleton variant="rounded" height={150} sx={{ flex: 1 }} />
                            <Skeleton variant="rounded" height={150} sx={{ flex: 1 }} />
                            <Skeleton variant="rounded" height={150} sx={{ flex: 1 }} />
                        </Box>
                    </Paper>
                ))}
                {gamesStatus === "error" && (
                    <Paper elevation={2} role="alert" sx={{ mb: 2.5, p: 3, textAlign: "center" }}>
                        <Typography sx={{ fontWeight: 600, mb: 0.5 }}>Couldn't load this week's games.</Typography>
                        <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>Check your connection and try again.</Typography>
                        <StevenButton onClick={loadAndRestore}>Try again</StevenButton>
                    </Paper>
                )}
                {gamesStatus === "ready" && games.length === 0 && (
                    <Paper elevation={2} sx={{ mb: 2.5, p: 3, textAlign: "center" }}>
                        <Typography sx={{ fontWeight: 600, mb: 0.5 }}>No games on the board yet.</Typography>
                        <Typography variant="body2" sx={{ color: "text.secondary" }}>Lines go up Tuesday morning. Go touch grass until then.</Typography>
                    </Paper>
                )}
                {gameEntries.map(renderGameCard)}
                {collapsedEntries.length > 0 && (
                    <>
                        <Button
                            fullWidth
                            onClick={() => setShowFinals(v => !v)}
                            aria-expanded={showFinals}
                            aria-controls="final-games"
                            sx={{ color: "text.secondary", textTransform: "none", fontSize: "0.9rem", py: 1.5, mb: 2.5, border: "1px dashed rgba(255,255,255,0.16)" }}
                        >
                            {showFinals
                                ? "Hide finished games"
                                : `Show ${collapsedEntries.length} finished ${collapsedEntries.length === 1 ? "game" : "games"} you're not in`}
                        </Button>
                        {showFinals && <Box id="final-games">{collapsedEntries.map(renderGameCard)}</Box>}
                    </>
                )}
                <Box sx={{ pb: 10 }} />
            </Box>
            {showSubmitBar && <Box sx={{
                position: "fixed",
                // Sit above the mobile tab bar and the iPhone home indicator.
                bottom: {
                    xs: `calc(${MOBILE_TAB_BAR_HEIGHT + 12}px + env(safe-area-inset-bottom))`,
                    md: "calc(20px + env(safe-area-inset-bottom))",
                },
                left: 0,
                right: 0,
                px: 2,
                zIndex: 1000,
                maxWidth: 600,
                mx: "auto",
                boxSizing: "border-box",
            }}>
                <StevenButton
                    onClick={() => setShowConfirm(true)}
                    disabled={pendingCount === 0}
                    sx={{
                        width: "100%",
                        py: 1.5,
                        fontSize: "1rem",
                        fontWeight: "bold",
                        borderRadius: "50px",
                        backgroundColor: "white",
                        color: "black",
                        boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
                        "&:hover": {
                            backgroundColor: "#f0f0f0",
                            boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
                        },
                        "&.Mui-disabled": {
                            backgroundColor: "#3a3a3a",
                            color: "rgba(255,255,255,0.6)",
                        },
                        transition: "all 0.2s ease-in-out",
                    }}
                >
                    {pendingCount === 0
                        ? `${pickedCount} of 5 picks saved`
                        : `Submit ${pendingCount} ${pendingCount === 1 ? "change" : "changes"} (${pickedCount} of 5 picked)`}
                </StevenButton>
            </Box>}
        </>
    );
};

export default StevenGameList;
