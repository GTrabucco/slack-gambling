import { useState, useEffect } from "react";
import Typography from "@mui/material/Typography";
import { FaFire } from "react-icons/fa";
import apiClient from "../../services/apiClient";
import DashboardCard, { DashboardCardMessage, DashboardCardRow } from "../Common/DashboardCard";
import { formatRecord } from "../../utils/formatRecord";
import { colors } from "../../theme";

const PerfectWeekWatch = () => {
    const [players, setPlayers] = useState([]);
    const [failed, setFailed] = useState(false);

    const load = () => {
        setFailed(false);
        apiClient.get("/api/perfect-week-watch")
            .then(res => setPlayers(res.data || []))
            .catch(() => setFailed(true));
    };

    useEffect(load, []);

    if (failed) {
        return (
            <DashboardCard title="Perfect Week Watch" accent="rgba(255,107,0,0.25)">
                <DashboardCardMessage onRetry={load}>Couldn't load who's still perfect.</DashboardCardMessage>
            </DashboardCard>
        );
    }

    // Hidden until someone qualifies (3-0 or better / 0-3 or worse).
    if (players.length === 0) return null;

    return (
        <DashboardCard title="Perfect Week Watch" accent="rgba(255,107,0,0.25)">
            {players.map((player) => (
                <DashboardCardRow
                    key={player.username}
                    player={player}
                    leading={<FaFire aria-hidden="true" style={{ fontSize: 13, color: colors.hot, flexShrink: 0 }} />}
                    trailing={
                        <Typography sx={{ fontSize: 12, fontWeight: 700, color: colors.hot, fontVariantNumeric: "tabular-nums" }}>
                            {formatRecord(player.record)}
                        </Typography>
                    }
                />
            ))}
        </DashboardCard>
    );
};

export default PerfectWeekWatch;
