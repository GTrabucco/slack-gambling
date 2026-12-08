import pickService from "../../../services/pickService";
import ClvRegradeReport from "../ClvRegradeReport";

const EarlyBird = () => (
  <ClvRegradeReport
    idPrefix="early-bird"
    title="Early Bird"
    description="Records if every pick that beat the closing line had been taken at the closing line instead. Points show wins and pushes players only got because they locked in the better number early. All other picks keep their real result."
    fetchReport={pickService.getEarlyBirdReport}
    atCloseLabel="At Closing Line"
    pointsLabel="Early Bird Bonus"
    linesLabel="Better Lines Taken"
    pointsChip={(points) => ({ label: `+${points} pts`, color: "success" })}
    flipsTitle="Picks the early line saved"
  />
);

export default EarlyBird;
