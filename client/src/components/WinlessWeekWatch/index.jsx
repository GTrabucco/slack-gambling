import { useState, useEffect } from "react";
import Typography from "@mui/material/Typography";
import { FaSnowflake } from "react-icons/fa";
import apiClient from "../../services/apiClient";
import DashboardCard, { DashboardCardRow } from "../Common/DashboardCard";
import { formatRecord } from "../../utils/formatRecord";
import { colors } from "../../theme";

const WinlessWeekWatch = () => {
    const [players, setPlayers] = useState([]);

    useEffect(() => {
        apiClient.get("/api/winless-week-watch")
            .then(res => setPlayers(res.data || []))
            .catch(() => {});
    }, []);

    if (players.length === 0) return null;

    return (
        <DashboardCard title="0/5 Week Watch" accent="rgba(79,195,247,0.25)">
            {players.map((player) => (
                <DashboardCardRow
                    key={player.username}
                    player={player}
                    leading={<FaSnowflake aria-hidden="true" style={{ fontSize: 13, color: colors.cold, flexShrink: 0 }} />}
                    trailing={
                        <Typography sx={{ fontSize: 12, fontWeight: 700, color: colors.cold, fontVariantNumeric: "tabular-nums" }}>
                            {formatRecord(player.record)}
                        </Typography>
                    }
                />
            ))}
        </DashboardCard>
    );
};

export default WinlessWeekWatch;
