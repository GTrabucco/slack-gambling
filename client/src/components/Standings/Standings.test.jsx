import { describe, expect, test, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import apiClient from '../../services/apiClient';
import Standings from './index';

vi.mock('../../services/apiClient');
vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => ({ user: { name: 'b@x.com' } }) }));
vi.mock('../Common/DonorBadge', () => ({ default: () => null }));

const row = (username, displayName, score, extra = {}) => ({
  username, displayName, score, donationAmount: 0, record: { wins: 5, losses: 3, pushes: 0 },
  gotwWins: 0, zeroWeeks: 0, perfectWeeks: 0, winningWeeks: 0, ...extra,
});

const board2026 = [row('a@x.com', 'Ann', 7, { gotwWins: 2 }), row('b@x.com', 'Ben', 7, { gotwWins: 1 }), row('c@x.com', 'Cal', -2)];
const board2025 = [row('z@x.com', 'Zed', 3)];

const renderPage = (path = '/standings') => render(<MemoryRouter initialEntries={[path]}><Standings /></MemoryRouter>);
const phoneList = () => screen.getAllByRole('list', { name: /standings/, hidden: true })[0];

afterEach(cleanup);
let handlers;
beforeEach(() => {
  handlers = {
    '/api/seasons': () => Promise.resolve({ data: ['2026', '2025'] }),
    '/api/leaderboard': ({ params }) => Promise.resolve({ data: params.season === '2026' ? board2026 : board2025 }),
    '/api/clv-summary': () => Promise.resolve({ data: { 'a@x.com': { total: 2.4, average: 0.12 } } }),
  };
  apiClient.get = vi.fn((url, config = {}) => handlers[url](config));
});

describe('Standings', () => {
  test('shows signed points, records, and the current user', async () => {
    renderPage();
    const list = await waitFor(phoneList);
    const items = within(list).getAllByRole('listitem', { hidden: true });
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('Ann');
    expect(items[0]).toHaveTextContent('+7');
    expect(items[0]).toHaveTextContent('5-3');
    expect(items[1]).toHaveAttribute('aria-current', 'true');
    expect(items[1]).toHaveTextContent('(you)');
    // GOTW wins broke the tie on points
    expect(items[0]).toHaveTextContent('(broke a tie)');
    expect(within(items[0]).getByRole('link', { name: /Ann/, hidden: true })).toHaveAttribute('href', '/pickhistory?user=a%40x.com&season=2026');
  });

  test('reads the season from the URL', async () => {
    renderPage('/standings?season=2025');
    const list = await waitFor(phoneList);
    expect(list).toHaveAttribute('aria-label', '2025 standings');
    expect(within(list).getByText('Zed')).toBeInTheDocument();
  });

  test('a slow response for an old season never replaces the new one', async () => {
    let resolveOld;
    handlers['/api/leaderboard'] = ({ params }) => params.season === '2026'
      ? new Promise((r) => { resolveOld = () => r({ data: board2026 }); })
      : Promise.resolve({ data: board2025 });
    renderPage();
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith('/api/leaderboard', { params: { season: '2026' } }));
    fireEvent.mouseDown(screen.getAllByRole('combobox')[0]);
    fireEvent.click(await screen.findByRole('option', { name: '2025' }));
    await waitFor(() => expect(phoneList()).toHaveAttribute('aria-label', '2025 standings'));
    resolveOld();
    await new Promise((r) => setTimeout(r, 0));
    expect(phoneList()).toHaveAttribute('aria-label', '2025 standings');
    expect(screen.queryByText('Ann')).not.toBeInTheDocument();
  });

  test('failed load offers a retry', async () => {
    let fail = true;
    handlers['/api/leaderboard'] = () => (fail ? Promise.reject(new Error('x')) : Promise.resolve({ data: board2026 }));
    renderPage();
    expect(await screen.findByText("Couldn't load the standings.")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(phoneList);
    expect(screen.queryByText("Couldn't load the standings.")).not.toBeInTheDocument();
  });

  test('empty season', async () => {
    handlers['/api/leaderboard'] = () => Promise.resolve({ data: [] });
    renderPage();
    expect(await screen.findByText(/Nobody's on the board yet/)).toBeInTheDocument();
  });
});
