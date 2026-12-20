import { useState, useEffect } from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import { FaCrown } from "react-icons/fa";
import apiClient from "../../services/apiClient";
import DashboardCard, { DashboardCardMessage, DashboardCardRow } from "../Common/DashboardCard";
import { formatRecord } from "../../utils/formatRecord";
import { colors } from "../../theme";

const RANK_STYLES = [
    { bg: "rgba(212,175,55,0.15)", text: colors.gold },
    { bg: "transparent", text: "#b0b0b0" },
    { bg: "transparent", text: "#9e9e9e" },
];

const formatScore = (score) => `${score > 0 ? `+${score}` : score} pts`;

const TopLeaderboard = () => {
    const [top3, setTop3] = useState([]);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);

    const load = () => {
        setLoading(true);
        setFailed(false);
        apiClient.get("/api/leaderboard")
            .then(res => setTop3((res.data || []).slice(0, 3)))
            .catch(() => setFailed(true))
            .finally(() => setLoading(false));
    };

    useEffect(load, []);

    if (loading) {
        return (
            <DashboardCard title="Top 3 Leaderboard">
                {[0, 1, 2].map((i) => (
                    <Box component="li" key={i} aria-hidden="true" sx={{ display: "flex", alignItems: "center", gap: 1, px: 2, py: 1, minHeight: 40 }}>
                        <Skeleton variant="text" width={24} />
                        <Skeleton variant="text" sx={{ flex: 1 }} />
                        <Skeleton variant="text" width={48} />
                    </Box>
                ))}
            </DashboardCard>
        );
    }

    if (failed) {
        return (
            <DashboardCard title="Top 3 Leaderboard">
                <DashboardCardMessage onRetry={load}>Couldn't load the standings.</DashboardCardMessage>
            </DashboardCard>
        );
    }

    if (top3.length === 0) return null;

    return (
        <DashboardCard title="Top 3 Leaderboard">
            {top3.map((player, rank) => {
                const leader = rank === 0;
                const style = RANK_STYLES[rank];
                return (
                    <DashboardCardRow
                        key={player.username || rank}
                        player={player}
                        sx={{ py: leader ? 1.5 : 1, background: style.bg }}
                        nameSx={leader ? { fontSize: 15, fontWeight: 700, color: colors.goldBright } : undefined}
                        leading={
                            <Typography sx={{ fontSize: leader ? 14 : 12, fontWeight: 800, color: style.text, width: 24, flexShrink: 0, letterSpacing: "0.05em" }}>
                                #{rank + 1}
                            </Typography>
                        }
                        nameSuffix={leader && <FaCrown aria-label="Leader" style={{ fontSize: 14, color: colors.gold, flexShrink: 0 }} />}
                        trailing={
                            <Box sx={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                                {player.record && (
                                    <Typography sx={{ fontSize: 12, color: "text.secondary", lineHeight: 1.2 }}>
                                        {formatRecord(player.record)}
                                    </Typography>
                                )}
                                <Typography sx={{ fontSize: leader ? 15 : 13, fontWeight: 700, color: style.text, lineHeight: 1.2 }}>
                                    {formatScore(player.score)}
                                </Typography>
                            </Box>
                        }
                    />
                );
            })}
        </DashboardCard>
    );
};

export default TopLeaderboard;
