import pickService from "../../../services/pickService";
import ClvRegradeReport from "../ClvRegradeReport";

const BeatTheClose = () => (
  <ClvRegradeReport
    idPrefix="beat-the-close"
    title="Beat the Close"
    description="Records if every pick that beat the closing line had been taken at the closing line instead. Points show wins and pushes players only got because they locked in the better number early. All other picks keep their real result."
    fetchReport={pickService.getBeatTheCloseReport}
    atCloseLabel="At Closing Line"
    pointsLabel="Beat the Close"
    linesLabel="Better Lines Taken"
    pointsChip={(points) => ({ label: `+${points} pts`, color: "success" })}
    flipsTitle="Picks the early line saved"
  />
);

export default BeatTheClose;
