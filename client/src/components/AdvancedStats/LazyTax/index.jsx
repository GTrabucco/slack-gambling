import pickService from "../../../services/pickService";
import ClvRegradeReport from "../ClvRegradeReport";

const LazyTax = () => (
  <ClvRegradeReport
    idPrefix="lazy-tax"
    title="Lazy Tax"
    description="Records if every pick had been updated to the closing line whenever the line moved in the player's favor after they picked. All other picks keep their real result."
    fetchReport={pickService.getLazyTaxReport}
    atCloseLabel="If Not Lazy"
    pointsLabel="Lazy Tax"
    linesLabel="Better Lines Missed"
    pointsChip={(points) => ({ label: `-${points} pts`, color: points >= 3 ? "error" : "warning" })}
    flipsTitle="Picks that would have changed"
  />
);

export default LazyTax;
