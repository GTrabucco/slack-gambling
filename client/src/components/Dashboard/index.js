import { useEffect, useState } from "react";
import './style.css'
import { useAuth0 } from "@auth0/auth0-react";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import StevenNotification from "../StevenNotification";
import StevenPayPopup from "../StevenPayPopup";
import StevenBetCard from "../StevenBetCard";
import StevenGameList from "../StevenGameList";
import GotwReveal from "../GotwReveal";
import TopLeaderboard from "../TopLeaderboard";
import PerfectWeekWatch from "../PerfectWeekWatch";
import WinlessWeekWatch from "../WinlessWeekWatch";
import userService from "../../services/userService";
import { getPickChanges } from "../../utils/pickChanges";

const Dashboard = () => {
  const [games, setGames] = useState([]);
  const [selectedPicks, setSelectedPicks] = useState([])
  const [tempPicks, setTempPicks] = useState([])
  const [errors, setError] = useState("")
  const [showVenmo, setShowVenmo] = useState(false)
  const [message, setMessage] = useState("");
  const [donationAmount, setDonationAmount] = useState(0);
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
      setMessage('Updated User Details');
    } catch (error) {
      setMessage('Error updating user details');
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
        setMessage('Error fetching user details');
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

  return (
    <div className="dashboard-container">
      <StevenNotification
        message={errors || message}
        setMessage={() => { setMessage(""); setError(""); }}
        type={errors ? "error" : "success"}
      />
      <StevenPayPopup
        showVenmo={showVenmo}
        setShowVenmo={setShowVenmo}
        setMessage={setMessage}
        user={user}
      />
      <Stack spacing={2} sx={{ maxWidth: 600, mx: "auto", pt: 3, "&:empty": { display: "none" } }}>
        <TopLeaderboard />
        <PerfectWeekWatch />
        <WinlessWeekWatch />
      </Stack>
      <Divider sx={{ my: 2 }} />
      <StevenBetCard
        selectedPicks={selectedPicks}
        tempPicks={tempPicks}
        setMessage={setMessage}
        setError={setError}
        getCommenceTimeByGameId={getCommenceTimeByGameId}
        user={user}
        gameStarted={gameStarted}
        setSelectedPicks={setSelectedPicks}
        setTempPicks={setTempPicks}
      />
      <GotwReveal games={games} gameStarted={gameStarted} />
      <Divider sx={{ my: 2 }} />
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
      />
    </div>
  );
};

export default Dashboard;