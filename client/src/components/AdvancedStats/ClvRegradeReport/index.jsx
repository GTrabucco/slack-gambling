import { Fragment, useEffect, useMemo, useState } from "react";
import { Alert, Box, Chip, Collapse, FormLabel, IconButton, Skeleton, Typography } from "@mui/material";
import { FaChevronDown, FaChevronRight } from "react-icons/fa";
import StevenSelect from "../../Common/StevenSelect";
import ResultIcon from "../../Common/ResultIcon";
import DonorBadge from "../../Common/DonorBadge";
import UserHistoryLink from "../../Common/UserHistoryLink";
import { formatRecord } from "../../../utils/formatRecord";
import {
  StevenTableContainer,
  StevenTable,
  StevenTableHead,
  StevenTableBody,
  StevenTableRow,
  StevenTableCell,
} from "../../Common/StevenTable";

const COLUMNS = 5;

const formatLine = (type, value) => {
  if (type === "over") return `O ${value}`;
  if (type === "under") return `U ${value}`;
  const n = Number(value);
  return n > 0 ? `+${n}` : String(n);
};

const addRecord = (a, b) => ({
  wins: a.wins + b.wins,
  losses: a.losses + b.losses,
  pushes: a.pushes + b.pushes,
});

// Collapse per-season rows into one row per player for the "All" view.
const combineSeasons = (rows) => {
  const byUser = {};
  for (const row of rows) {
    const existing = byUser[row.username];
    if (!existing) {
      byUser[row.username] = { ...row, flips: row.flips.map((f) => ({ ...f, season: row.season })) };
      continue;
    }
    existing.actual = addRecord(existing.actual, row.actual);
    existing.atClose = addRecord(existing.atClose, row.atClose);
    existing.lines += row.lines;
    existing.points += row.points;
    existing.flips.push(...row.flips.map((f) => ({ ...f, season: row.season })));
  }
  return Object.values(byUser);
};

// Shared page for the CLV re-grade reports (Lazy Tax, Beat the Close). Rows come from
// buildClvRegradeRows on the server: actual record vs. record at the closing line,
// `points` (how far the record moves) and `lines` (picks on the report's side of CLV).
const ClvRegradeReport = ({
  idPrefix,
  title,
  description,
  fetchReport,
  atCloseLabel,
  pointsLabel,
  linesLabel,
  pointsChip,
  flipsTitle,
}) => {
  const [allRows, setAllRows] = useState([]);
  const [seasonOptions, setSeasonOptions] = useState(["All"]);
  const [selectedSeason, setSelectedSeason] = useState("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(null);

  useEffect(() => {
    fetchReport()
      .then((response) => {
        const data = response.data || [];
        setAllRows(data);
        const seasons = [...new Set(data.map((d) => String(d.season)).filter(Boolean))].sort((a, b) => b - a);
        setSeasonOptions(["All", ...seasons]);
        if (seasons.length) setSelectedSeason(seasons[0]);
      })
      .catch(() => setError(`Couldn't load the ${title} report. Try again in a minute.`))
      .finally(() => setLoading(false));
  }, [fetchReport, title]);

  const rows = useMemo(() => {
    const filtered = selectedSeason === "All"
      ? combineSeasons(allRows)
      : allRows.filter((d) => String(d.season) === selectedSeason);
    return [...filtered].sort((a, b) => b.points - a.points || b.lines - a.lines);
  }, [allRows, selectedSeason]);

  const toggle = (username) => setExpanded((cur) => (cur === username ? null : username));

  return (
    <StevenTableContainer sx={{ maxWidth: 900, margin: "auto", mt: 3 }}>
      <Typography variant="h5" component="h1" sx={{ p: 2, fontWeight: "bold", textAlign: "center" }}>
        {title}
      </Typography>

      <Typography variant="body2" color="text.secondary" sx={{ px: 2, pb: 1, textAlign: "center" }}>
        {description}
      </Typography>

      <Box sx={{ px: 2, pb: 2 }}>
        <FormLabel id={`${idPrefix}-season`}>Season</FormLabel>
        <StevenSelect
          value={selectedSeason}
          onChange={(e) => { setSelectedSeason(e.target.value); setExpanded(null); }}
          options={seasonOptions.map((s) => ({ value: s, label: s }))}
          inputProps={{ "aria-labelledby": `${idPrefix}-season` }}
        />
      </Box>

      {error && <Alert severity="error" sx={{ mx: 2, mb: 2 }}>{error}</Alert>}

      <StevenTableContainer sx={{ margin: "0 16px 16px 16px", width: "auto" }}>
        <StevenTable>
          <StevenTableHead>
            <StevenTableRow>
              <StevenTableCell>Player</StevenTableCell>
              <StevenTableCell>Actual</StevenTableCell>
              <StevenTableCell>{atCloseLabel}</StevenTableCell>
              <StevenTableCell>{pointsLabel}</StevenTableCell>
              <StevenTableCell>{linesLabel}</StevenTableCell>
            </StevenTableRow>
          </StevenTableHead>
          <StevenTableBody>
            {loading ? (
              [0, 1, 2, 3].map((i) => (
                <StevenTableRow key={i} aria-hidden="true">
                  {Array.from({ length: COLUMNS }).map((_, j) => (
                    <StevenTableCell key={j}><Skeleton variant="text" /></StevenTableCell>
                  ))}
                </StevenTableRow>
              ))
            ) : rows.length === 0 ? (
              <StevenTableRow>
                <StevenTableCell colSpan={COLUMNS} sx={{ textAlign: "center", color: "text.secondary" }}>
                  {error ? "—" : "No graded picks with a closing line yet."}
                </StevenTableCell>
              </StevenTableRow>
            ) : (
              rows.map((row) => {
                const open = expanded === row.username;
                const hasFlips = row.flips.length > 0;
                const panelId = `${idPrefix}-flips-${row.username}`;
                return (
                  <Fragment key={row.username}>
                    <StevenTableRow>
                      <StevenTableCell>
                        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                          <IconButton
                            size="small"
                            onClick={() => toggle(row.username)}
                            disabled={!hasFlips}
                            aria-expanded={open}
                            aria-controls={panelId}
                            aria-label={`${open ? "Hide" : "Show"} ${flipsTitle.toLowerCase()} for ${row.displayName}`}
                            sx={{ visibility: hasFlips ? "visible" : "hidden" }}
                          >
                            {open ? <FaChevronDown size={11} /> : <FaChevronRight size={11} />}
                          </IconButton>
                          <UserHistoryLink username={row.username}>{row.displayName}</UserHistoryLink>
                          {row.donationAmount > 0 && <DonorBadge amount={row.donationAmount} />}
                        </Box>
                      </StevenTableCell>
                      <StevenTableCell sx={{ fontVariantNumeric: "tabular-nums" }}>{formatRecord(row.actual)}</StevenTableCell>
                      <StevenTableCell sx={{ fontVariantNumeric: "tabular-nums" }}>{formatRecord(row.atClose)}</StevenTableCell>
                      <StevenTableCell>
                        {row.points > 0 ? (
                          <Chip size="small" {...pointsChip(row.points)} />
                        ) : (
                          <Typography component="span" sx={{ fontSize: 13, color: "text.secondary" }}>None</Typography>
                        )}
                      </StevenTableCell>
                      <StevenTableCell sx={{ fontVariantNumeric: "tabular-nums" }}>{row.lines}</StevenTableCell>
                    </StevenTableRow>
                    {hasFlips && (
                      <StevenTableRow>
                        <StevenTableCell colSpan={COLUMNS} sx={{ p: 0, borderBottom: open ? undefined : "none" }}>
                          <Collapse in={open} unmountOnExit>
                            <Box id={panelId} sx={{ px: 2, py: 1.5, bgcolor: "rgba(255,255,255,0.03)" }}>
                              <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary", mb: 1 }}>
                                {flipsTitle}
                              </Typography>
                              <StevenTable>
                                <StevenTableHead>
                                  <StevenTableRow>
                                    {selectedSeason === "All" && <StevenTableCell>Season</StevenTableCell>}
                                    <StevenTableCell>Wk</StevenTableCell>
                                    <StevenTableCell>Pick</StevenTableCell>
                                    <StevenTableCell>Took</StevenTableCell>
                                    <StevenTableCell>Closed</StevenTableCell>
                                    <StevenTableCell>Result</StevenTableCell>
                                  </StevenTableRow>
                                </StevenTableHead>
                                <StevenTableBody>
                                  {row.flips.map((f, i) => (
                                    <StevenTableRow key={i}>
                                      {selectedSeason === "All" && <StevenTableCell>{f.season}</StevenTableCell>}
                                      <StevenTableCell>{f.week}</StevenTableCell>
                                      <StevenTableCell>{f.text}</StevenTableCell>
                                      <StevenTableCell>{formatLine(f.type, f.pickValue)}</StevenTableCell>
                                      <StevenTableCell>{formatLine(f.type, f.closingLine)}</StevenTableCell>
                                      <StevenTableCell>
                                        <Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.75 }}>
                                          <ResultIcon result={f.actualResult} />
                                          <Box component="span" aria-hidden="true" sx={{ color: "text.secondary" }}>→</Box>
                                          <Box component="span" sx={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>would have been</Box>
                                          <ResultIcon result={f.closingResult} />
                                        </Box>
                                      </StevenTableCell>
                                    </StevenTableRow>
                                  ))}
                                </StevenTableBody>
                              </StevenTable>
                            </Box>
                          </Collapse>
                        </StevenTableCell>
                      </StevenTableRow>
                    )}
                  </Fragment>
                );
              })
            )}
          </StevenTableBody>
        </StevenTable>
      </StevenTableContainer>
    </StevenTableContainer>
  );
};

export default ClvRegradeReport;
