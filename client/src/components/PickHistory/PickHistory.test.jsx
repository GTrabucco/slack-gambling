import { describe, expect, test, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import apiClient from '../../services/apiClient';
import pickService from '../../services/pickService';
import userService from '../../services/userService';
import PickHistory from './index';

vi.mock('../../services/apiClient');
vi.mock('../../services/pickService');
vi.mock('../../services/userService');
vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => ({ user: { name: 'me@x.com' } }) }));

const pick = (id, season, week, result, extra = {}) => ({
  _id: id, season, week, result, type: 'dog', homeTeam: 'Buffalo Bills', awayTeam: 'New England Patriots',
  value: 6, text: 'New England Patriots +6', createdAt: `2026-09-0${id}T00:00:00Z`, ...extra,
});

const picks2026 = [pick('1', 2026, 1, 1), pick('2', 2026, 2, -1)];
const picks2025 = [pick('3', 2025, 1, 1)];

const renderPage = (path = '/pickhistory') => render(<MemoryRouter initialEntries={[path]}><PickHistory /></MemoryRouter>);

afterEach(cleanup);
beforeEach(() => {
  apiClient.get = vi.fn(() => Promise.resolve({ data: ['2026', '2025'] }));
  userService.getByUsername = vi.fn(() => Promise.resolve({ data: [{ displayName: 'Rocco' }] }));
  pickService.getPickHistory = vi.fn((username, season) => Promise.resolve({
    data: season === '2026' ? picks2026 : season === '2025' ? picks2025 : [...picks2026, ...picks2025],
  }));
});

describe('PickHistory', () => {
  test('shows total, record, week groups and readable picks', async () => {
    renderPage();
    expect(await screen.findByText('0 pts')).toBeInTheDocument();
    expect(screen.getByText(/1-1/)).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: 'Week 2' })).toBeInTheDocument();
    expect(screen.getAllByText('Patriots')[0]).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Dispute week 2: Patriots \+6 @ Bills/ })).toHaveLength(1);
  });

  test('"All" keeps seasons apart', async () => {
    renderPage('/pickhistory?season=All');
    expect(await screen.findByRole('rowheader', { name: '2026 · Week 1' })).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: '2025 · Week 1' })).toBeInTheDocument();
  });

  test("another player's page has no dispute buttons and uses their name", async () => {
    renderPage('/pickhistory?user=rocco%40x.com&season=2025');
    expect(await screen.findByRole('heading', { name: "Rocco's Pick History" })).toBeInTheDocument();
    await screen.findByRole('rowheader', { name: 'Week 1' });
    expect(pickService.getPickHistory).toHaveBeenCalledWith('rocco@x.com', '2025');
    expect(screen.queryByRole('button', { name: /Dispute/ })).not.toBeInTheDocument();
  });

  test('a slow response for an old season is ignored', async () => {
    let resolveOld;
    pickService.getPickHistory = vi.fn((u, season) => (season === '2026'
      ? new Promise((r) => { resolveOld = () => r({ data: picks2026 }); })
      : Promise.resolve({ data: picks2025 })));
    renderPage();
    await waitFor(() => expect(pickService.getPickHistory).toHaveBeenCalledWith('me@x.com', '2026'));
    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: '2025 season' }));
    await screen.findByText('+1 pts');
    resolveOld();
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByText('+1 pts')).toBeInTheDocument();
    expect(screen.queryByRole('rowheader', { name: 'Week 2' })).not.toBeInTheDocument();
  });

  test('failed load offers a retry', async () => {
    let fail = true;
    pickService.getPickHistory = vi.fn(() => (fail ? Promise.reject(new Error('x')) : Promise.resolve({ data: picks2026 })));
    renderPage();
    expect(await screen.findByText("Couldn't load these picks.")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('rowheader', { name: 'Week 2' })).toBeInTheDocument();
  });

  test('empty season', async () => {
    pickService.getPickHistory = vi.fn(() => Promise.resolve({ data: [] }));
    renderPage();
    await waitFor(() => expect(screen.getByText(/No graded picks here yet/)).toBeInTheDocument());
  });
});
