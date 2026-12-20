import { useId } from "react";
import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import Button from "@mui/material/Button";
import DonorBadge from "../DonorBadge";
import UserHistoryLink from "../UserHistoryLink";

const DIVIDER = "1px solid rgba(255,255,255,0.06)";

// Shared shell for the small summary cards on the dashboard
// (Top 3 Leaderboard, Perfect Week Watch, 0/5 Week Watch).
const DashboardCard = ({ title, accent = "rgba(255,255,255,0.08)", children }) => {
    const headingId = useId();
    return (
        <Paper
            component="section"
            aria-labelledby={headingId}
            elevation={3}
            sx={{ borderRadius: 2, overflow: "hidden", border: `1px solid ${accent}` }}
        >
            <Box sx={{ px: 2, py: 1, borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                <Typography
                    id={headingId}
                    component="h2"
                    sx={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.15em", textTransform: "uppercase", color: "text.secondary" }}
                >
                    {title}
                </Typography>
            </Box>
            <Box component="ul" sx={{ m: 0, p: 0, listStyle: "none", "& > li:not(:last-of-type)": { borderBottom: DIVIDER } }}>
                {children}
            </Box>
        </Paper>
    );
};

// One player row: leading slot (icon or rank), linked name + donor badge (+ optional suffix), trailing slot.
export const DashboardCardRow = ({ leading, player, nameSuffix, trailing, sx, nameSx }) => (
    <Box component="li" sx={{ display: "flex", alignItems: "center", gap: 1, px: 2, py: 1, minHeight: 40, ...sx }}>
        {leading}
        <Typography
            component="span"
            sx={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 500, color: "text.primary", display: "flex", alignItems: "center", gap: 0.5, ...nameSx }}
        >
            <UserHistoryLink username={player.username}>{player.displayName}</UserHistoryLink>
            {player.donationAmount > 0 && <DonorBadge amount={player.donationAmount} />}
            {nameSuffix}
        </Typography>
        {trailing}
    </Box>
);

// A card row for "couldn't load" (with Retry) and similar one-line messages.
export const DashboardCardMessage = ({ children, onRetry }) => (
    <Box component="li" role={onRetry ? "alert" : undefined} sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, px: 2, py: 0.5, minHeight: 44 }}>
        <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{children}</Typography>
        {onRetry && (
            <Button size="small" onClick={onRetry} sx={{ textTransform: "none", fontWeight: 600, minHeight: 36 }}>
                Retry
            </Button>
        )}
    </Box>
);

export default DashboardCard;
