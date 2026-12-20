import { FaTrash } from 'react-icons/fa';
import { BsArrowCounterclockwise } from 'react-icons/bs';
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Chip from "@mui/material/Chip";
import Skeleton from "@mui/material/Skeleton";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import ResultIcon from "../Common/ResultIcon";
import { colors, getResultColor } from "../../theme";
import { getPickChanges, PICK_TYPES, pickTypeLabel } from "../../utils/pickChanges";
import { logoFor, pickParts } from "../../utils/pickText";
import {
    StevenTableContainer,
    StevenTable,
    StevenTableBody,
    StevenTableRow,
    StevenTableCell
} from "../Common/StevenTable";

const iconButtonStyle = {
    cursor: 'pointer',
    display: 'inline-flex',
    justifyContent: 'center',
    alignItems: 'center',
    width: '100%',
    minHeight: 44,
};

// Pick label with each team's logo beside its name/code.
const PickLabel = ({ pick, short }) => pickParts(pick, { short }).map((part, i) => part.team ? (
    <span key={i} className="pick-team">
        <img src={logoFor(part.team)} alt="" width={18} height={18} />
        {part.label}
    </span>
) : (
    <span key={i}>{part.text}</span>
));

// "Pick a favorite", "Pick an underdog", "Pick the GOTW".
const jumpLabel = (type) => {
    if (type === "gotw") return "Pick the GOTW";
    const label = pickTypeLabel(type).toLowerCase();
    return `Pick ${/^[aeiou]/.test(label) ? "an" : "a"} ${label}`;
};

const StevenBetCard = ({ selectedPicks, tempPicks, setError, getCommenceTimeByGameId, gameStarted, setTempPicks, loading = false, canJumpTo = () => false, onJumpToOpenGame }) => {
    // Stage a removal like any other change: it shows "Will be removed" with an
    // undo, and only reaches the server when the player submits.
    const stageRemoval = (pick) => {
        if (gameStarted(getCommenceTimeByGameId(pick.gameId))) {
            setError("That game has already kicked off, so this pick is locked.");
            return;
        }
        setTempPicks(prev => prev.filter(p => p.type !== pick.type));
    }

    // Discard an unsubmitted change for this pick type, restoring the saved pick (if any).
    const undoChange = (type) => {
        const saved = selectedPicks.find(p => p.type === type);
        setTempPicks(prev => {
            const without = prev.filter(p => p.type !== type);
            return saved ? [...without, saved] : without;
        });
    };

    const safeSelected = Array.isArray(selectedPicks) ? selectedPicks : [];
    const safeTemp = Array.isArray(tempPicks) ? tempPicks : [];
    const { count: pendingCount } = getPickChanges(safeSelected, safeTemp);

    const renderAction = (label, icon, onActivate, color) => (
        <span
            onClick={onActivate}
            style={{ ...iconButtonStyle, color }}
            aria-label={label}
            title={label}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onActivate();
                }
            }}
        >
            {icon}
        </span>
    );

    return (
        <Box sx={{ maxWidth: 600, mx: "auto", my: 2 }}>
            <Paper elevation={3} sx={{ borderRadius: 2, overflow: "hidden", border: "1px solid rgba(255,255,255,0.08)" }}>
                <Box sx={{ px: 2, py: 1, borderBottom: "1px solid rgba(255,255,255,0.08)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <Typography component="h2" sx={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.15em", textTransform: "uppercase", color: "text.secondary", m: 0 }}>
                        My Picks
                    </Typography>
                    {pendingCount > 0 && (
                        <Typography sx={{ fontSize: 12, color: colors.lineMoved, fontWeight: 600 }}>
                            {pendingCount} unsubmitted {pendingCount === 1 ? "change" : "changes"}
                        </Typography>
                    )}
                </Box>
                <StevenTableContainer sx={{ overflowX: "visible" }}>
                    <StevenTable sx={{ minWidth: 0, tableLayout: "fixed", width: "100%" }}>
                        <StevenTableBody sx={{ "& .MuiTableRow-root:nth-of-type(odd)": { backgroundColor: "transparent" } }}>
                        {PICK_TYPES.map((type) => {
                            const saved = safeSelected.find(obj => obj.type === type);
                            const staged = safeTemp.find(obj => obj.type === type);
                            const isPending = !!staged && (!saved || saved.gameId !== staged.gameId || saved.text !== staged.text);
                            const isRemoving = !staged && !!saved;
                            const pick = isRemoving ? saved : staged;
                            const value = pick ? <PickLabel pick={pick} /> : null;
                            const shortValue = pick ? <PickLabel pick={pick} short /> : null;

                            const result = !isPending && !isRemoving ? saved?.result : undefined;
                            const rowColor = getResultColor(result)
                                ?? (type === 'gotw'
                                    ? { bg: "transparent", text: colors.gold }
                                    : { bg: "transparent", text: "inherit" });

                            return (
                                <StevenTableRow key={type} sx={{
                                    "&.MuiTableRow-root": { backgroundColor: `${rowColor.bg} !important` },
                                    "& td": { color: rowColor.text, fontWeight: pick ? "bold" : "normal" },
                                    ...(isPending || isRemoving ? { boxShadow: `inset 3px 0 0 ${colors.lineMoved}` } : {}),
                                }}>
                                    <StevenTableCell sx={{ whiteSpace: "normal", wordBreak: "break-word", width: "30%" }}>
                                        <b>{pickTypeLabel(type)}</b>
                                    </StevenTableCell>
                                    <StevenTableCell sx={{ whiteSpace: "normal", wordBreak: "break-word" }}>
                                        <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, flexWrap: "wrap" }}>
                                            <ResultIcon result={result} color={rowColor.text} />
                                            {loading ? (
                                                <Skeleton variant="text" width="70%" aria-hidden="true" />
                                            ) : value ? (
                                                <Box component="span" className={isRemoving ? "pick-removed" : undefined} sx={{ flex: "1 1 0", minWidth: 0 }}>
                                                    <span className="pick-label-long">{value}</span>
                                                    <span className="pick-label-short" aria-hidden="true">{shortValue}</span>
                                                </Box>
                                            ) : canJumpTo(type) && onJumpToOpenGame ? (
                                                <ButtonBase
                                                    onClick={() => onJumpToOpenGame(type)}
                                                    sx={{
                                                        font: "inherit",
                                                        fontWeight: 500,
                                                        color: "text.secondary",
                                                        textDecoration: "underline",
                                                        textUnderlineOffset: "3px",
                                                        minHeight: 32,
                                                        "&:hover": { color: "text.primary" },
                                                        "&.Mui-focusVisible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2, borderRadius: 0.5 },
                                                    }}
                                                >
                                                    {jumpLabel(type)}
                                                </ButtonBase>
                                            ) : (
                                                <span aria-label="No pick">–</span>
                                            )}
                                            {(isPending || isRemoving) && (
                                                <Box sx={{ flexBasis: "100%" }}>
                                                <Chip
                                                    label={isRemoving ? "Will be removed" : "Not submitted"}
                                                    size="small"
                                                    variant="outlined"
                                                    sx={{ height: 22, fontSize: 12, fontWeight: 600, color: colors.lineMoved, borderColor: colors.lineMoved }}
                                                />
                                                </Box>
                                            )}
                                        </Box>
                                    </StevenTableCell>
                                    <StevenTableCell sx={{ whiteSpace: "nowrap", width: 56, px: 0.5, py: 0, textAlign: "center" }}>
                                        {(isPending || isRemoving)
                                            ? renderAction(`Undo ${pickTypeLabel(type)} change`, <BsArrowCounterclockwise size={22} />, () => undoChange(type), colors.lineMoved)
                                            : saved && renderAction(`Remove ${pickTypeLabel(type)} pick`, <FaTrash />, () => stageRemoval(saved), rowColor.text)}
                                    </StevenTableCell>
                                </StevenTableRow>
                            );
                        })}
                    </StevenTableBody>
                </StevenTable>
            </StevenTableContainer>
            </Paper>
        </Box>
    );
};

export default StevenBetCard;
