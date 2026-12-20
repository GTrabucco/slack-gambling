import { getPickChanges, PICK_TYPES } from "./pickChanges";

// Staged (unsubmitted) picks live only in React state, and mobile browsers can
// evict a background tab without firing beforeunload. Mirror them to
// localStorage so switching to the group chat mid-pick doesn't lose them.

const STORAGE_PREFIX = "sg:stagedPicks:";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const storageKey = (username) => `${STORAGE_PREFIX}${username}`;

export const saveStagedPicks = (username, picks) => {
    if (!username) return;
    try {
        localStorage.setItem(storageKey(username), JSON.stringify({ picks, savedAt: Date.now() }));
    } catch (_) { /* storage full or disabled: fall back to in-memory only */ }
};

export const clearStagedPicks = (username) => {
    if (!username) return;
    try {
        localStorage.removeItem(storageKey(username));
    } catch (_) { }
};

export const loadStagedPicks = (username, now = Date.now()) => {
    if (!username) return null;
    try {
        const raw = localStorage.getItem(storageKey(username));
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed?.picks) || now - (parsed.savedAt ?? 0) > MAX_AGE_MS) {
            clearStagedPicks(username);
            return null;
        }
        return parsed.picks;
    } catch (_) {
        return null;
    }
};

// Merge stored staged picks over the server's saved picks for this week.
// Returns the picks to stage, or null when nothing restorable remains.
//   - Stored picks from another week (a game not in this slate) are discarded.
//   - A type whose saved pick has kicked off stays as saved (it's locked).
//   - A staged pick in a game that has kicked off is dropped (it can't be submitted).
export const mergeStagedPicks = ({ stored, saved = [], games = [], gameStarted }) => {
    if (!Array.isArray(stored)) return null;
    const gameById = new Map(games.map(g => [g.gameId, g]));
    if (stored.some(p => !gameById.has(p.gameId))) return null;

    const isLocked = (pick) => !!pick && gameStarted(gameById.get(pick.gameId)?.commence_time);

    const merged = PICK_TYPES.map(type => {
        const savedPick = saved.find(p => p.type === type);
        const stagedPick = stored.find(p => p.type === type);
        if (isLocked(savedPick)) return savedPick;
        if (isLocked(stagedPick)) return savedPick;
        return stagedPick;
    }).filter(Boolean);

    return getPickChanges(saved, merged).count > 0 ? merged : null;
};
