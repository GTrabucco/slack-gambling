import { useState, useEffect } from "react";
import Typography from "@mui/material/Typography";
import { FaFire } from "react-icons/fa";
import apiClient from "../../services/apiClient";
import DashboardCard, { DashboardCardRow } from "../Common/DashboardCard";
import { formatRecord } from "../../utils/formatRecord";
import { colors } from "../../theme";

const PerfectWeekWatch = () => {
    const [players, setPlayers] = useState([]);

    useEffect(() => {
        apiClient.get("/api/perfect-week-watch")
            .then(res => setPlayers(res.data || []))
            .catch(() => {});
    }, []);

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
