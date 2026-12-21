import { logoFor, pickParts } from "../../../utils/pickText";

// A pick label with each team's logo beside its name, e.g. [NE] Patriots @ [BUF] Bills · Under 44.5.
// `short` uses team codes (NE @ BUF). Falls back to the stored text for picks without team data.
const PickLabel = ({ pick, short }) => pickParts(pick, { short }).map((part, i) => part.team ? (
    <span key={i} className="pick-team">
        <img src={logoFor(part.team)} alt="" width={18} height={18} />
        {part.label}
    </span>
) : (
    <span key={i}>{part.text}</span>
));

// Full nicknames normally, team codes on narrow phones (see .pick-label-* in index.css).
export const ResponsivePickLabel = ({ pick }) => (
    <>
        <span className="pick-label-long"><PickLabel pick={pick} /></span>
        <span className="pick-label-short" aria-hidden="true"><PickLabel pick={pick} short /></span>
    </>
);

export default PickLabel;
