// Order the week's slate around what the player can still do.
//
//   1. Open games (not kicked off), by kickoff — the only ones you can pick.
//   2. Games in progress, yours first.
//   3. Finished games you have a pick in.
//   4. Finished games you're not in — returned separately so the UI can
//      collapse them.
//
// The Game of the Week card leads while it's open; once it kicks off it moves
// to the head of the started section. The GOTW game also appears in the
// regular list, since it carries the regular pick types too.

const byKickoff = (a, b) => new Date(a.commence_time) - new Date(b.commence_time);

export const orderGameEntries = ({ games = [], gotwGameId, pickedGameIds = new Set(), gameStarted, isFinal }) => {
    const open = [];
    const liveMine = [];
    const liveOther = [];
    const finalMine = [];
    const finalOther = [];

    [...games].sort(byKickoff).forEach(game => {
        const mine = pickedGameIds.has(game.gameId);
        if (!gameStarted(game.commence_time)) open.push(game);
        else if (!isFinal(game)) (mine ? liveMine : liveOther).push(game);
        else (mine ? finalMine : finalOther).push(game);
    });

    const toEntries = (list) => list.map(game => ({ game, isGotw: false }));
    const gotwGame = games.find(g => g.gameId === gotwGameId);
    const gotwEntry = gotwGame ? [{ game: gotwGame, isGotw: true }] : [];
    const gotwOpen = gotwGame && !gameStarted(gotwGame.commence_time);

    const visible = gotwOpen
        ? [...gotwEntry, ...toEntries(open), ...toEntries([...liveMine, ...liveOther, ...finalMine])]
        : [...toEntries(open), ...gotwEntry, ...toEntries([...liveMine, ...liveOther, ...finalMine])];

    return { visible, collapsed: toEntries(finalOther) };
};

// The Game of the Week: the game flagged isGotw, or else the week's last game.
export const getGotwGameId = (games = []) => {
    if (games.length === 0) return null;
    return games.find(g => g.isGotw)?.gameId
        ?? [...games].sort((a, b) => new Date(b.commence_time) - new Date(a.commence_time))[0].gameId;
};
