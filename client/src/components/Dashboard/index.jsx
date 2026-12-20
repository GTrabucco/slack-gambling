import { useEffect, useState } from "react";
import './style.css'
import { useAuth0 } from "@auth0/auth0-react";
import Stack from "@mui/material/Stack";
import StevenNotification from "../StevenNotification";
import StevenPayPopup from "../StevenPayPopup";
import StevenBetCard from "../StevenBetCard";
import StevenGameList from "../StevenGameList";
import { MOBILE_TAB_BAR_HEIGHT } from "../MobileTabBar";
import TopLeaderboard from "../TopLeaderboard";
import PerfectWeekWatch from "../PerfectWeekWatch";
import WinlessWeekWatch from "../WinlessWeekWatch";
import userService from "../../services/userService";
import { getPickChanges } from "../../utils/pickChanges";
import { getGotwGameId } from "../../utils/gameOrder";

// Toasts sit just above the floating Submit pill (and the mobile tab bar),
// inside the thumb zone.
const PILL_CLEARANCE = 48 + 12;
const NOTIFICATION_OFFSET = {
  xs: `calc(${MOBILE_TAB_BAR_HEIGHT + 12 + PILL_CLEARANCE}px + env(safe-area-inset-bottom))`,
  sm: `calc(${MOBILE_TAB_BAR_HEIGHT + 12 + PILL_CLEARANCE}px + env(safe-area-inset-bottom))`,
  md: `calc(${20 + PILL_CLEARANCE}px + env(safe-area-inset-bottom))`,
};

const Dashboard = () => {
  const [games, setGames] = useState([]);
  const [selectedPicks, setSelectedPicks] = useState([])
  const [tempPicks, setTempPicks] = useState([])
  const [errors, setError] = useState("")
  const [showVenmo, setShowVenmo] = useState(false)
  const [message, setMessage] = useState("");
  const [donationAmount, setDonationAmount] = useState(0);
  const [picksLoaded, setPicksLoaded] = useState(false);
  const { user } = useAuth0();

  const createUserDetails = async (e) => {
    try {
      const username = user.name;
      await userService.updateUserDetails({
        username: username,
        displayName: "",
        receiveSundayReminder: false,
        phoneNumber: ""
      });
    } catch (error) {
      setError("Couldn't set up your account. Refresh to try again.");
    }
  };

  useEffect(() => {
    const fetchUserDetails = async () => {
      try {
        const response = await userService.getByUsername(user.name);
        const details = response.data[0];
        if (!details) {
          createUserDetails();
        }

        if (!details || !("hasPaid" in details)) {
          setShowVenmo(true);
        } else if (details.hasPaid === false) {
          setShowVenmo(true);
        } else {
          setShowVenmo(false);
        }
        setDonationAmount(Number(details?.donationAmount) || 0);

      } catch (error) {
        setError("Couldn't load your account. Refresh to try again.");
      }
    };

    fetchUserDetails();
  }, [user.name]);

  // Warn before closing/reloading the tab while picks are staged but not submitted.
  const pendingCount = getPickChanges(selectedPicks, tempPicks).count;
  useEffect(() => {
    if (pendingCount === 0) return;
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [pendingCount]);

  const getCommenceTimeByGameId = (gameId) => {
    const obj = games.find(item => item["gameId"] === gameId);
    return obj?.commence_time;
  }

  const gameStarted = (commenceTime) => {
    const currentTime = new Date();
    const targetTime = new Date(commenceTime);
    return currentTime > targetTime
  }

  // An empty My Picks row can jump to a game where that pick can still be made.
  const gotwGame = games.find(g => g.gameId === getGotwGameId(games));
  const canJumpTo = (type) => type === "gotw"
    ? !!gotwGame && !gameStarted(gotwGame.commence_time)
    : games.some(g => !gameStarted(g.commence_time));

  const jumpToOpenGame = (type) => {
    const card = type === "gotw"
      ? document.querySelector('#gotw-card[data-open="true"]')
      : document.querySelector('#game-picks-form [data-open="true"]:not(#gotw-card)');
    if (!card) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    card.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    card.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
  };

  return (
    <div className="dashboard-container">
      <StevenNotification
        message={errors || message}
        setMessage={() => { setMessage(""); setError(""); }}
        type={errors ? "error" : "success"}
        bottomOffset={NOTIFICATION_OFFSET}
      />
      <StevenPayPopup
        showVenmo={showVenmo}
        setShowVenmo={setShowVenmo}
        setMessage={setMessage}
        user={user}
      />
      {/* Phones: one column. Desktop: summary cards and My Picks on the left
          (My Picks sticks while you scroll), games on the right. */}
      <div className="dashboard-grid">
        <div className="dashboard-side">
          <Stack spacing={2} sx={{ maxWidth: 600, mx: "auto", pt: 3, "&:empty": { display: "none" } }}>
            <TopLeaderboard />
            <PerfectWeekWatch />
            <WinlessWeekWatch />
          </Stack>
          <div className="dashboard-mypicks">
            <StevenBetCard
              selectedPicks={selectedPicks}
              tempPicks={tempPicks}
              setError={setError}
              getCommenceTimeByGameId={getCommenceTimeByGameId}
              gameStarted={gameStarted}
              setTempPicks={setTempPicks}
              loading={!picksLoaded}
              canJumpTo={canJumpTo}
              onJumpToOpenGame={jumpToOpenGame}
            />
          </div>
        </div>
        <section className="dashboard-main" aria-labelledby="games-heading">
          <h2 id="games-heading" className="visually-hidden">This week's games</h2>
          <StevenGameList
            tempPicks={tempPicks}
            setMessage={setMessage}
            gameStarted={gameStarted}
            setTempPicks={setTempPicks}
            setError={setError}
            user={user}
            donationAmount={donationAmount}
            selectedPicks={selectedPicks}
            setSelectedPicks={setSelectedPicks}
            getCommenceTimeByGameId={getCommenceTimeByGameId}
            games={games}
            setGames={setGames}
            setPicksLoaded={setPicksLoaded}
          />
        </section>
      </div>
    </div>
  );
};

export default Dashboard;