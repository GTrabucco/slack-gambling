import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import StevenGameList from './index';
import StevenBetCard from '../StevenBetCard';
import apiClient from '../../services/apiClient';

vi.mock('../../services/apiClient', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}));

const HOUR = 60 * 60 * 1000;
const at = (offsetHours) => new Date(Date.now() + offsetHours * HOUR).toISOString();

const makeGames = () => [
  { gameId: 'g-final', home_team: 'Miami Dolphins', away_team: 'New York Jets', home_spread: '-3.5', away_spread: '3.5', over: '41.5', under: '41.5', commence_time: at(-6) },
  { gameId: 'g-open', home_team: 'Kansas City Chiefs', away_team: 'Las Vegas Raiders', home_spread: '-7', away_spread: '7', over: '47.5', under: '47.5', commence_time: at(3), isGotw: true },
  { gameId: 'g-open2', home_team: 'Buffalo Bills', away_team: 'Jacksonville Jaguars', home_spread: '-2.5', away_spread: '2.5', over: '44', under: '44', commence_time: at(5) },
];

let savedPicks;
let games;

const mockApi = () => {
  apiClient.get.mockImplementation((url, config) => {
    switch (url) {
      case '/api/games': return Promise.resolve({ data: games });
      case '/api/get-weekly-picks':
        return Promise.resolve({ data: config?.params?.username ? savedPicks : [] });
      case '/api/feature-access-settings': return Promise.resolve({ data: { publicBettingThreshold: null } });
      default: return Promise.resolve({ data: [] });
    }
  });
  apiClient.post.mockResolvedValue({ data: { success: true } });
};

const user = { name: 'player@example.com', email: 'player@example.com' };

// Mirrors how Dashboard owns the shared pick state.
const Harness = ({ onMessage = () => {}, onError = () => {}, onJump = () => {} }) => {
  const [g, setGames] = useState([]);
  const [selectedPicks, setSelectedPicks] = useState([]);
  const [tempPicks, setTempPicks] = useState([]);
  const [picksLoaded, setPicksLoaded] = useState(false);
  const gameStarted = (t) => new Date() > new Date(t);
  const getCommenceTimeByGameId = (id) => g.find(x => x.gameId === id)?.commence_time;
  return (
    <>
      <StevenBetCard
        selectedPicks={selectedPicks}
        tempPicks={tempPicks}
        setError={onError}
        getCommenceTimeByGameId={getCommenceTimeByGameId}
        gameStarted={gameStarted}
        setTempPicks={setTempPicks}
        loading={!picksLoaded}
        canJumpTo={() => g.some(x => !gameStarted(x.commence_time))}
        onJumpToOpenGame={onJump}
      />
      <StevenGameList
        tempPicks={tempPicks}
        setMessage={onMessage}
        gameStarted={gameStarted}
        setTempPicks={setTempPicks}
        setError={onError}
        user={user}
        donationAmount={0}
        selectedPicks={selectedPicks}
        setSelectedPicks={setSelectedPicks}
        getCommenceTimeByGameId={getCommenceTimeByGameId}
        games={g}
        setGames={setGames}
        setPicksLoaded={setPicksLoaded}
      />
    </>
  );
};

beforeEach(() => {
  savedPicks = [];
  games = makeGames();
  mockApi();
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe('pick controls', () => {
  test('team tiles and totals are named, pressable buttons', async () => {
    render(<Harness />);
    const dog = await screen.findByRole('button', { name: 'Jacksonville Jaguars +2.5, Underdog' });
    expect(dog).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(dog);
    expect(dog).toHaveAttribute('aria-pressed', 'true');

    expect(screen.getByRole('button', { name: 'Over 44' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Kansas City Chiefs -7, Game of the Week' })).toBeEnabled();
  });

  test('controls in a started game are disabled', async () => {
    render(<Harness />);
    await screen.findByRole('button', { name: 'Jacksonville Jaguars +2.5, Underdog' });
    fireEvent.click(screen.getByRole('button', { name: /finished game you're not in/ }));
    expect(screen.getByRole('button', { name: 'New York Jets +3.5, Underdog' })).toBeDisabled();
  });
});

describe('ordering', () => {
  test('open games come first and finished games you are not in are collapsed', async () => {
    render(<Harness />);
    await screen.findByRole('button', { name: 'Jacksonville Jaguars +2.5, Underdog' });
    expect(screen.queryByRole('button', { name: 'New York Jets +3.5, Underdog' })).toBeNull();
    const toggle = screen.getByRole('button', { name: "Show 1 finished game you're not in" });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'New York Jets +3.5, Underdog' })).toBeInTheDocument();
  });
});

describe('submit flow', () => {
  test('confirm dialog lists missing picks and their cost', async () => {
    render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: 'Jacksonville Jaguars +2.5, Underdog' }));
    fireEvent.click(screen.getByRole('button', { name: /Submit 1 change/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText("You're submitting 1 of 5. Every missing pick is −1, so don't leave points on the table.")).toBeInTheDocument();
    expect(within(dialog).getAllByText('No pick (counts as −1)')).toHaveLength(4);
    expect(within(dialog).getByRole('button', { name: 'Submit 1 of 5' })).toBeInTheDocument();
  });

  test('a failed save keeps unsaved picks staged and explains it', async () => {
    const onError = vi.fn();
    apiClient.post.mockRejectedValueOnce({ response: { data: { error: 'That game has already started — pick is locked' } } });
    render(<Harness onError={onError} />);
    const dog = await screen.findByRole('button', { name: 'Jacksonville Jaguars +2.5, Underdog' });
    fireEvent.click(dog);
    fireEvent.click(screen.getByRole('button', { name: /Submit 1 change/ }));
    await act(async () => {
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Submit 1 of 5' }));
    });
    await waitFor(() => expect(onError).toHaveBeenCalledWith(
      "That game has already started — pick is locked. Anything that didn't save is still marked in My Picks."
    ));
    expect(dog).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Not submitted')).toBeInTheDocument();
  });
});

describe('staged picks survive a reload', () => {
  test('restores staged picks from localStorage', async () => {
    const onMessage = vi.fn();
    localStorage.setItem('sg:stagedPicks:player@example.com', JSON.stringify({
      savedAt: Date.now(),
      picks: [{ gameId: 'g-open2', homeTeam: 'Buffalo Bills', awayTeam: 'Jacksonville Jaguars', type: 'dog', value: 2.5, text: 'Jacksonville Jaguars +2.5' }],
    }));
    render(<Harness onMessage={onMessage} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Jacksonville Jaguars +2.5, Underdog' })).toHaveAttribute('aria-pressed', 'true'));
    expect(onMessage).toHaveBeenCalledWith("Found a change you never submitted. It doesn't count until you hit Submit.");
  });

  test('saves staged changes as they happen', async () => {
    render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: 'Over 44' }));
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem('sg:stagedPicks:player@example.com'));
      expect(stored.picks).toEqual([expect.objectContaining({ type: 'over', gameId: 'g-open2' })]);
    });
  });
});

describe('My Picks remove', () => {
  test('trash stages a removal instead of deleting on the server', async () => {
    savedPicks = [{ gameId: 'g-open2', homeTeam: 'Buffalo Bills', awayTeam: 'Jacksonville Jaguars', type: 'dog', value: 2.5, text: 'Jacksonville Jaguars +2.5' }];
    render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Underdog pick' }));
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(screen.getByText('Will be removed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo Underdog change' })).toBeInTheDocument();
  });
});

describe('loading, empty and error states', () => {
  test('shows a retry when the games fail to load, and recovers', async () => {
    const ok = apiClient.get.getMockImplementation();
    apiClient.get.mockImplementation((url, config) =>
      url === '/api/games' ? Promise.reject(new Error('offline')) : ok(url, config));
    render(<Harness />);
    expect(await screen.findByText("Couldn't load this week's games.")).toBeInTheDocument();
    apiClient.get.mockImplementation(ok);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Jacksonville Jaguars +2.5, Underdog' })).toBeInTheDocument();
  });

  test('explains an empty slate and hides the Submit bar', async () => {
    games = [];
    render(<Harness />);
    expect(await screen.findByText('No games on the board yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /picks saved/ })).toBeNull();
  });

  test('empty My Picks rows jump to an open game', async () => {
    const onJump = vi.fn();
    render(<Harness onJump={onJump} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pick an underdog' }));
    expect(onJump).toHaveBeenCalledWith('dog');
    expect(screen.getByRole('button', { name: 'Pick the GOTW' })).toBeInTheDocument();
  });
});

describe('game-day status', () => {
  test('shows a lock countdown inside two hours of kickoff', async () => {
    games = makeGames().map(g => g.gameId === 'g-open2' ? { ...g, commence_time: at(0.5) } : g);
    render(<Harness />);
    expect(await screen.findByText(/^Locks in (29|30)m$/)).toBeInTheDocument();
    // The game three hours out shows no countdown.
    expect(screen.getAllByText(/^Locks in/)).toHaveLength(1);
  });

  test('a picked tile shows whether it is covering while the game is live', async () => {
    games = makeGames().map(g => g.gameId === 'g-open2' ? { ...g, commence_time: at(-1) } : g);
    savedPicks = [{ gameId: 'g-open2', homeTeam: 'Buffalo Bills', awayTeam: 'Jacksonville Jaguars', type: 'dog', value: 2.5, text: 'Jacksonville Jaguars +2.5' }];
    const ok = apiClient.get.getMockImplementation();
    apiClient.get.mockImplementation((url, config) => url === '/api/live-scores'
      ? Promise.resolve({ data: { games: [{ away_team: 'Jacksonville Jaguars', home_team: 'Buffalo Bills', state: 'in', is_completed: false, status_short_detail: '3rd 2:00', away_score: 17, home_score: 21 }] } })
      : ok(url, config));
    render(<Harness />);
    expect(await screen.findByText('Down 1.5')).toBeInTheDocument();
    expect(screen.getByText('Updated just now')).toBeInTheDocument();
  });
});
