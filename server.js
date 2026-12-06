import express from 'express';
import cors from 'cors';
import { MongoClient, ObjectId } from 'mongodb';
import dotenv from 'dotenv';
import path, { dirname } from 'path';
import { fileURLToPath } from 'url';
import cron from 'node-cron';
import tuesdayJob, { fetchAndStoreTeamIds, fetchAndStoreRecords } from './tuesdayjobnew.js';
import sundayReminder from './sundayremindernew.js';
import refreshJob from './refreshjobnew.js';
import checkOddsAlerts from './oddsAlertJob.js';
import { getLiveScoreboard, getWeeklyResults } from './espnapi.js';
import { calculatePickResult } from './processpicksnew.js';
import { logCronRun } from './cronLogger.js';
import twilio from 'twilio';
import RateLimit from 'express-rate-limit';
import * as cheerio from 'cheerio';

dotenv.config();

// Safety net: without these, any single unhandled error (e.g. a rejected
// promise from one request) crashes the entire Node process — taking the
// site down for every concurrent user, not just the one who hit it. Log
// and keep the server alive instead of exiting.
process.on('uncaughtException', (error) => {
    console.error('Uncaught exception:', error);
});
process.on('unhandledRejection', (reason) => {
    console.error('Unhandled promise rejection:', reason);
});

const app = express();
// Heroku sits behind one proxy hop; trust it so req.ip (and rate limiting) uses the real client IP.
app.set("trust proxy", 1);

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const allowedOrigins = [
    'https://slackgambling.com',
    'https://www.slackgambling.com',
    'https://slackgambling-babd5a00a8e8.herokuapp.com',
    'http://localhost:3000'
];

const limiter = RateLimit({
    windowMs: 15 * 60 * 1000,
    max: 1000,
});

app.use(limiter);
app.use(cors({
    origin: function (origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) {
            callback(null, true);
        } else {
            callback(new Error('Not allowed by CORS'));
        }
    }
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'client/build')));

const uri = process.env.MONGODB_URI;
const DATABASE_NAME = process.env.DATABASE_NAME;
const client = new MongoClient(uri);

const connectDB = async () => {
    try {
        await client.connect();
        console.log('MongoDB connected');
        const db = client.db(DATABASE_NAME);
        const teamIdCount = await db.collection('Team_IDs').countDocuments();
        if (teamIdCount === 0) {
            console.log('Team_IDs collection empty — seeding...');
            await fetchAndStoreTeamIds(db);
        }
        const recordsCount = await db.collection('Team_Records').countDocuments();
        if (recordsCount === 0) {
            console.log('Team_Records collection empty — seeding...');
            await fetchAndStoreRecords(db);
        }
    } catch (error) {
        console.error(error);
    }
}

connectDB().then(() => scheduleLiveScoring());

// Twilio alert helper for cron failures — max 1 text per job per hour
const twilioClient = new twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
const failureAlertLastSent = {};
async function sendFailureAlert(jobName, error) {
    const now = Date.now();
    const lastSent = failureAlertLastSent[jobName] || 0;
    if (now - lastSent < 60 * 60 * 1000) {
        console.warn(`Suppressing duplicate failure alert for "${jobName}" (cooldown active)`);
        return;
    }
    failureAlertLastSent[jobName] = now;
    try {
        await twilioClient.messages.create({
            body: `🚨 ${jobName} failed: ${error.message}`,
            from: '+18334966404',
            to: process.env.ADMIN_PHONE_NUMBER,
        });
    } catch (e) {
        console.error('Failed to send failure alert via Twilio:', e);
    }
}

// MongoDB indexes
async function createIndexes() {
    try {
        const db = client.db(DATABASE_NAME);
        await db.collection('Picks').createIndex({ username: 1, type: 1 });
        await db.collection('Picks_History').createIndex({ username: 1, week: 1, season: 1 });
        await db.collection('Games').createIndex({ gameId: 1 });
        await db.collection('Games').createIndex({ week: 1 });
        console.log('MongoDB indexes created');
    } catch (e) {
        console.error('Failed to create indexes:', e);
    }
}
createIndexes();

// Strict rate limiter for sensitive routes
const submitLimiter = RateLimit({ windowMs: 15 * 60 * 1000, max: 60 });
const adminLimiter = RateLimit({ windowMs: 15 * 60 * 1000, max: 20 });

// Toggleable cron jobs — admins can enable/disable these from the UI without redeploying.
// Each entry's `enabled` flag is looked up in the Cron_Settings collection before the job runs.
const CRON_JOB_DEFINITIONS = [
    { jobKey: 'sundayReminder', label: 'Sunday Reminder', schedule: 'Sundays 9:00am ET' },
    { jobKey: 'tuesdayJob', label: 'Tuesday Job', schedule: 'Tuesdays 6:00am ET' },
    { jobKey: 'refreshJobWeekday', label: 'Refresh Job (Mon-Sat)', schedule: 'Every 30 min, Mon-Sat' },
    { jobKey: 'refreshJobSunday', label: 'Refresh Job (Sunday)', schedule: 'Every 15 min, Sunday' },
];

async function isCronJobEnabled(jobKey) {
    try {
        const db = client.db(DATABASE_NAME);
        const setting = await db.collection('Cron_Settings').findOne({ jobKey });
        // Default to enabled if no setting has been saved yet.
        return setting ? setting.enabled !== false : true;
    } catch (e) {
        console.error(`Failed to check cron job enabled state for "${jobKey}":`, e);
        return true;
    }
}

cron.schedule("0 9 * * 0", async () => {
    if (!(await isCronJobEnabled('sundayReminder'))) {
        console.log("Sunday Reminder is disabled, skipping.");
        return;
    }
    try {
        const result = await sundayReminder();
    } catch (error) {
        console.error("Failed to send Sunday reminder:", error);
        await sendFailureAlert('Sunday Reminder', error);
    }
},
    {
        timezone: "America/New_York"
    }
);

// Tuesday 6am ET: process last week's picks and load full week of games
cron.schedule("0 6 * * 2", async () => {
    if (!(await isCronJobEnabled('tuesdayJob'))) {
        console.log("Tuesday Job is disabled, skipping.");
        return;
    }
    console.log("Running automatic Tuesday job...");
    try {
        await tuesdayJob();
        await scheduleLiveScoring();
    } catch (error) {
        console.error("Automatic Tuesday job failed:", error);
        await sendFailureAlert('Tuesday Job', error);
    }
},
    { timezone: "America/New_York" }
);

// Refresh lines: Mon–Sat every 30 minutes ET
cron.schedule("*/30 * * * 1-6", async () => {
    if (!(await isCronJobEnabled('refreshJobWeekday'))) {
        console.log("Refresh Job (Mon-Sat) is disabled, skipping.");
        return;
    }
    try {
        await refreshJob();
    } catch (error) {
        console.error("Refresh job (Mon-Sat) failed:", error);
        await sendFailureAlert('Refresh Job (Mon-Sat)', error);
        return;
    }
    try {
        await checkOddsAlerts();
    } catch (error) {
        console.error("Odds alert check (Mon-Sat) failed:", error);
    }
},
    { timezone: "America/New_York" }
);

// Refresh lines: Sunday every 15 minutes ET
cron.schedule("*/15 * * * 0", async () => {
    if (!(await isCronJobEnabled('refreshJobSunday'))) {
        console.log("Refresh Job (Sunday) is disabled, skipping.");
        return;
    }
    try {
        await refreshJob();
    } catch (error) {
        console.error("Refresh job (Sunday) failed:", error);
        await sendFailureAlert('Refresh Job (Sunday)', error);
        return;
    }
    try {
        await checkOddsAlerts();
    } catch (error) {
        console.error("Odds alert check (Sunday) failed:", error);
    }
},
    { timezone: "America/New_York" }
);

// Shared live scoreboard cache — all clients share one ESPN fetch, refreshed every 45s
let scoreboardCache = null;
let scoreboardCacheAt = 0;
const SCOREBOARD_CACHE_TTL = 45 * 1000;

async function getCachedScoreboard() {
    if (scoreboardCache && Date.now() - scoreboardCacheAt < SCOREBOARD_CACHE_TTL) {
        return scoreboardCache;
    }
    scoreboardCache = await getLiveScoreboard();
    scoreboardCacheAt = Date.now();
    return scoreboardCache;
}

// Final scores aren't persisted anywhere once picks are graded, so reports that need
// historical final scores (e.g. the worst-beats report) re-fetch them from ESPN on
// demand. Results for a completed week never change, so cache them for process lifetime.
const weeklyResultsCache = new Map();

// The worst-beats report recomputes over every graded pick on each request, which is
// expensive and rarely changes (only when Picks_History is written to). Cache the
// computed response per season and invalidate whenever a pick is graded/edited/deleted.
const worstBeatsReportCache = new Map();
const lazyTaxReportCache = new Map();
// Called whenever picks are graded or edited; clears every report cache derived from pick results.
function invalidateWorstBeatsCache() {
    worstBeatsReportCache.clear();
    lazyTaxReportCache.clear();
}

async function getCachedWeeklyResults(season, weekType, week) {
    const key = `${season}|${weekType}|${week}`;
    if (weeklyResultsCache.has(key)) return weeklyResultsCache.get(key);
    const results = await getWeeklyResults(season, weekType, week);
    // Only cache if every game in the week is completed — otherwise scores could still change.
    if (results.length > 0 && results.every(r => r.completed)) {
        weeklyResultsCache.set(key, results);
    }
    return results;
}

// Concurrency guard — prevent overlapping processLivePickResults runs
let livePicksRunning = false;

// Real-time pick processing: every 5 min during NFL game windows
// Thursday night (8pm–midnight), Sunday (1pm–midnight), Monday night (8pm–midnight)
async function processLivePickResults() {
    if (livePicksRunning) {
        console.log('processLivePickResults: skipping — previous run still in progress');
        return;
    }
    livePicksRunning = true;
    try {
        const db = client.db(DATABASE_NAME);
        const config = await db.collection('Config').findOne({ _id: 'current' });
        if (!config) return;
        const { season } = config;
        // Config.week is kept in sync with the currently loaded Games by tuesdayjobnew.js.
        const week = parseInt(config.week);

        const scoreboard = await getCachedScoreboard();
        const completedGames = scoreboard.games?.filter(g => g.is_completed) ?? [];
        if (completedGames.length === 0) return;

        const picksCollection = db.collection('Picks');
        const picksHistoryCollection = db.collection('Picks_History');
        const gamesCollection = db.collection('Games');

        for (const game of completedGames) {
            // Bridge ESPN competition ID → stored gameId via team names
            const gameDoc = await gamesCollection.findOne({
                home_team: game.home_team,
                away_team: game.away_team,
            });

            if (!gameDoc) {
                const msg = `no game doc found for ${game.away_team} @ ${game.home_team}`;
                console.warn(`processLivePickResults: ${msg}`);
                await logCronRun('processLivePickResults', 'warn', msg);
                continue;
            }

            const unscoredPicks = await picksCollection.find({
                gameId: gameDoc.gameId,
                result: { $exists: false },
            }).toArray();
            if (unscoredPicks.length === 0) continue;

            let scored = 0;
            let failed = 0;
            for (const pick of unscoredPicks) {
                try {
                    const result = calculatePickResult(pick, {
                        homeTeam: game.home_team,
                        awayTeam: game.away_team,
                        homeScore: game.home_score,
                        awayScore: game.away_score,
                    });

                    await picksCollection.updateOne(
                        { _id: pick._id },
                        { $set: { result, scoredAt: new Date() } }
                    );

                    const { _id, ...pickWithoutId } = pick;
                    await picksHistoryCollection.insertOne({
                        ...pickWithoutId,
                        result,
                        week,
                        season,
                        scoredAt: new Date(),
                    });
                    scored++;
                } catch (pickErr) {
                    failed++;
                    const msg = `Error scoring pick ${pick._id} (${pick.username} ${pick.type}): ${pickErr.message}`;
                    console.error(msg);
                    await logCronRun('processLivePickResults', 'error', msg);
                }
            }
            const summary = `Scored ${scored}/${unscoredPicks.length} pick(s) for ${game.away_team} @ ${game.home_team}${failed > 0 ? ` (${failed} failed)` : ''}`;
            console.log(summary);
            await logCronRun('processLivePickResults', failed > 0 ? 'partial' : 'success', summary);
            if (scored > 0) invalidateWorstBeatsCache();
        }
    } catch (error) {
        const msg = `processLivePickResults error: ${error.message}`;
        console.error(msg);
        await logCronRun('processLivePickResults', 'error', msg);
    } finally {
        livePicksRunning = false;
    }
}

let liveScoringTimeout = null;
let liveScoringInterval = null;

async function scheduleLiveScoring() {
    // Clear any existing schedule
    if (liveScoringTimeout) { clearTimeout(liveScoringTimeout); liveScoringTimeout = null; }
    if (liveScoringInterval) { clearInterval(liveScoringInterval); liveScoringInterval = null; }

    try {
        const db = client.db(DATABASE_NAME);
        const now = new Date().toISOString();

        // Find the next game that hasn't started yet (future games only)
        const nextGame = await db.collection('Games').findOne(
            { commence_time: { $gt: now } },
            { sort: { commence_time: 1 } }
        );

        // Also check if there are any started games with unscored picks right now
        const startedGames = await db.collection('Games').find(
            { commence_time: { $lte: now } },
            { projection: { gameId: 1 } }
        ).toArray();
        const startedIds = startedGames.map(g => g.gameId);
        const hasUnscoredStarted = startedIds.length > 0 && await db.collection('Picks').findOne({
            gameId: { $in: startedIds },
            result: { $exists: false },
        }) !== null;

        if (hasUnscoredStarted) {
            // Games already started with unscored picks — begin immediately
            const begin = async () => {
                const msg = 'Live scoring interval started (catch-up for already-started games).';
                console.log(msg);
                await logCronRun('scheduleLiveScoring', 'info', msg);
                liveScoringInterval = setInterval(async () => {
                    await processLivePickResults();
                    if (!(await hasUnscoredPicks())) {
                        const doneMsg = 'Live scoring interval stopped — all picks for started games scored. Rescheduling for next game.';
                        console.log(doneMsg);
                        await logCronRun('scheduleLiveScoring', 'info', doneMsg);
                        clearInterval(liveScoringInterval);
                        liveScoringInterval = null;
                        await scheduleLiveScoring();
                    }
                }, 5 * 60 * 1000);
                processLivePickResults();
            };
            begin();
            return;
        }

        if (!nextGame?.commence_time) {
            const msg = 'scheduleLiveScoring: no upcoming games found, skipping.';
            console.log(msg);
            await logCronRun('scheduleLiveScoring', 'info', msg);
            return;
        }

        const startAt = new Date(nextGame.commence_time);
        const delay = startAt - Date.now();

        const hasUnscoredPicks = async () => {
            const db = client.db(DATABASE_NAME);
            const now = new Date().toISOString();
            const startedGames = await db.collection('Games').find(
                { commence_time: { $lt: now } },
                { projection: { gameId: 1 } }
            ).toArray();
            if (startedGames.length === 0) return false;
            const startedIds = startedGames.map(g => g.gameId);
            const unscored = await db.collection('Picks').findOne({
                gameId: { $in: startedIds },
                result: { $exists: false },
            });
            return unscored !== null;
        };

        const tick = async () => {
            await processLivePickResults();
            if (!(await hasUnscoredPicks())) {
                const doneMsg = 'Live scoring interval stopped — all picks for started games scored. Rescheduling for next game.';
                console.log(doneMsg);
                await logCronRun('scheduleLiveScoring', 'info', doneMsg);
                clearInterval(liveScoringInterval);
                liveScoringInterval = null;
                // Reschedule for the next game that hasn't started yet
                await scheduleLiveScoring();
            }
        };

        const begin = async () => {
            const msg = `Live scoring interval started for games at ${startAt.toISOString()}.`;
            console.log(msg);
            await logCronRun('scheduleLiveScoring', 'info', msg);
            liveScoringInterval = setInterval(tick, 5 * 60 * 1000);
            tick(); // run immediately when first game starts
        };

        if (delay <= 0) {
            // First game already started (or starting now)
            begin();
        } else {
            const sleepMsg = `scheduleLiveScoring: sleeping until ${startAt.toISOString()}`;
            console.log(sleepMsg);
            await logCronRun('scheduleLiveScoring', 'info', sleepMsg);
            liveScoringTimeout = setTimeout(begin, delay);
        }
    } catch (error) {
        const msg = `scheduleLiveScoring error: ${error.message}`;
        console.error(msg);
        await logCronRun('scheduleLiveScoring', 'error', msg);
    }
}


app.get('/api/live-scores', async (req, res) => {
    try {
        const scoreboard = await getLiveScoreboard();
        res.json(scoreboard);
    } catch (error) {
        console.error('Error fetching live scoreboard:', error);
        res.status(500).json({ error: 'Error fetching live scores' });
    }
});

app.post('/api/process-live-picks', adminLimiter, async (req, res) => {
    try {
        await processLivePickResults();
        res.json({ message: 'Live pick processing triggered successfully' });
    } catch (error) {
        console.error('Error processing live picks:', error);
        res.status(500).json({ error: 'Error processing live picks', details: error.message });
    }
});

app.get('/api/games', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const data = await db.collection('Games').find({}).toArray();
        res.json(data);
    } catch (error) {
        res.status(500).json({ error: 'Error fetching data from MongoDB' });
    }
});

app.get('/api/line-movements', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const limit = Math.min(parseInt(req.query.limit) || 50, 200);
        const filter = req.query.gameId ? { gameId: req.query.gameId } : {};
        const data = await db.collection('Line_Movements')
            .find(filter)
            .sort({ timestamp: -1 })
            .limit(limit)
            .toArray();
        res.json(data);
    } catch (error) {
        res.status(500).json({ error: 'Error fetching line movements' });
    }
});

app.post('/api/games', adminLimiter, async (req, res) => {
    try {
        const { gameId, commence_time, home_team, away_team, home_spread, away_spread, over, under, season, week, venue_name, venue_city, venue_state, venue_country, venue_indoor, neutral_site } = req.body;
        if (!home_team || !away_team || !commence_time) {
            return res.status(400).json({ error: 'home_team, away_team, and commence_time are required' });
        }
        const db = client.db(DATABASE_NAME);
        const game = {
            gameId: gameId || null, commence_time, home_team, away_team,
            home_spread: home_spread || null, away_spread: away_spread || null,
            over: over || null, under: under || null, season, week, isGotw: false,
            venue_name: venue_name || null, venue_city: venue_city || null,
            venue_state: venue_state || null, venue_country: venue_country || null,
            venue_indoor: venue_indoor === true, neutral_site: neutral_site === true,
        };
        const result = await db.collection('Games').insertOne(game);
        res.json({ success: true, insertedId: result.insertedId });
    } catch (error) {
        console.error('Error creating game:', error);
        res.status(500).json({ error: 'Error creating game' });
    }
});

app.put('/api/games/:id', adminLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const { gameId, commence_time, home_team, away_team, home_spread, away_spread, over, under, season, week, venue_name, venue_city, venue_state, venue_country, venue_indoor, neutral_site } = req.body;
        const db = client.db(DATABASE_NAME);
        await db.collection('Games').updateOne(
            { _id: new ObjectId(id) },
            { $set: {
                gameId, commence_time, home_team, away_team,
                home_spread: home_spread || null, away_spread: away_spread || null,
                over: over || null, under: under || null, season, week,
                venue_name: venue_name || null, venue_city: venue_city || null,
                venue_state: venue_state || null, venue_country: venue_country || null,
                venue_indoor: venue_indoor === true, neutral_site: neutral_site === true,
            } }
        );
        res.json({ success: true });
    } catch (error) {
        console.error('Error updating game:', error);
        res.status(500).json({ error: 'Error updating game' });
    }
});

app.put('/api/games/:id/gotw', adminLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const db = client.db(DATABASE_NAME);
        const game = await db.collection('Games').findOne({ _id: new ObjectId(id) });
        if (game?.isGotw) {
            // Already GOTW — unset it
            await db.collection('Games').updateOne({ _id: new ObjectId(id) }, { $set: { isGotw: false } });
        } else {
            // Set this as GOTW, clear all others
            await db.collection('Games').updateMany({}, { $set: { isGotw: false } });
            await db.collection('Games').updateOne({ _id: new ObjectId(id) }, { $set: { isGotw: true } });
        }
        res.json({ success: true });
    } catch (error) {
        console.error('Error setting GOTW:', error);
        res.status(500).json({ error: 'Error setting game of the week' });
    }
});

app.delete('/api/games/:id', adminLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const db = client.db(DATABASE_NAME);
        await db.collection('Games').deleteOne({ _id: new ObjectId(id) });
        res.json({ success: true });
    } catch (error) {
        console.error('Error deleting game:', error);
        res.status(500).json({ error: 'Error deleting game' });
    }
});

app.get('/api/games-history', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const data = await db.collection('Games_History').find({}).toArray();
        res.json(data);
    } catch (error) {
        res.status(500).json({ error: 'Error fetching data from MongoDB' });
    }
});

app.get('/api/get-game', async (req, res) => {
    try {
        const { gameId } = req.query;
        const db = client.db(DATABASE_NAME);
        const data = await db.collection('Games').find({ gameId: gameId }).toArray();

        // Older games were stored before venue tracking was added and are missing
        // venue_city/venue_country, which makes the weather tab fall back to guessing
        // the home team's usual stadium (wrong for neutral-site/international games).
        // Backfill from the live scoreboard (current week) and persist it so this only
        // needs to happen once per game.
        const needsBackfill = data.filter(g => !g.venue_city);
        if (needsBackfill.length > 0) {
            try {
                const { games: liveGames } = await getCachedScoreboard();
                for (const game of needsBackfill) {
                    const live = liveGames.find(g => String(g.gameId) === String(game.gameId));
                    if (!live || !live.venue_city) continue;
                    const venueUpdate = {
                        venue_name: live.venue_name,
                        venue_city: live.venue_city,
                        venue_state: live.venue_state,
                        venue_country: live.venue_country,
                        venue_indoor: live.venue_indoor,
                        neutral_site: live.neutral_site,
                    };
                    Object.assign(game, venueUpdate);
                    await db.collection('Games').updateOne({ _id: game._id }, { $set: venueUpdate });
                }
            } catch (backfillError) {
                console.error('Error backfilling venue data:', backfillError.message);
            }
        }

        res.json(data);
    } catch (error) {
        res.status(500).json({ error: 'Error fetching data from MongoDB' });
    }
});

app.post('/api/tuesday-job', adminLimiter, async (req, res) => {
    try {
        const { season, week, weekType } = req.body || {};
        const result = await tuesdayJob(season, week, weekType);
        res.json({ message: 'Tuesday job executed successfully', result });
    } catch (error) {
        console.error('Tuesday Job Error:', error);
        res.status(500).json({ error: 'Tuesday job failed', details: error.message });
    }
});

app.get('/api/config', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const config = await db.collection('Config').findOne({ _id: 'current' });
        res.json(config || {});
    } catch (error) {
        res.status(500).json({ error: 'Error fetching config' });
    }
});

app.post('/api/config', adminLimiter, async (req, res) => {
    try {
        const { season, week, weekType } = req.body;
        const db = client.db(DATABASE_NAME);
        await db.collection('Config').updateOne(
            { _id: 'current' },
            { $set: { season, week: parseInt(week), weekType: parseInt(weekType) } },
            { upsert: true }
        );
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: 'Error updating config' });
    }
});


app.get('/api/text-history', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const logs = await db.collection('Text_History').aggregate([
            { $sort: { Date: -1 } },
            { $limit: 200 },
            {
                $lookup: {
                    from: 'User_Details',
                    localField: 'Number',
                    foreignField: 'phoneNumber',
                    as: 'user',
                    pipeline: [{ $project: { username: 1 } }],
                }
            },
            {
                $addFields: {
                    Username: { $arrayElemAt: ['$user.username', 0] }
                }
            },
            { $project: { user: 0 } },
        ]).toArray();
        res.json(logs);
    } catch (error) {
        res.status(500).json({ error: 'Error fetching text history' });
    }
});

app.get('/api/cron-logs', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const logs = await db.collection('Cron_Logs').find({}).sort({ timestamp: -1 }).limit(100).toArray();
        res.json(logs);
    } catch (error) {
        res.status(500).json({ error: 'Error fetching cron logs' });
    }
});

app.put('/api/cron-logs/:id/read', adminLimiter, async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const log = await db.collection('Cron_Logs').findOne({ _id: new ObjectId(req.params.id) });
        if (!log) return res.status(404).json({ error: 'Log not found' });
        await db.collection('Cron_Logs').updateOne(
            { _id: new ObjectId(req.params.id) },
            { $set: { read: !log.read } }
        );
        res.json({ read: !log.read });
    } catch (error) {
        res.status(500).json({ error: 'Error toggling log read status' });
    }
});

app.get('/api/cron-logs/unread-errors/count', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const count = await db.collection('Cron_Logs').countDocuments({ status: 'error', read: { $ne: true } });
        res.json({ count });
    } catch (error) {
        res.status(500).json({ error: 'Error fetching unread error count' });
    }
});

// Returns the toggle state for every schedulable cron job, defaulting unsaved jobs to enabled.
app.get('/api/cron-jobs', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const settings = await db.collection('Cron_Settings').find({}).toArray();
        const settingsByKey = Object.fromEntries(settings.map((s) => [s.jobKey, s]));
        const jobs = CRON_JOB_DEFINITIONS.map((def) => ({
            ...def,
            enabled: settingsByKey[def.jobKey] ? settingsByKey[def.jobKey].enabled !== false : true,
        }));
        res.json(jobs);
    } catch (error) {
        res.status(500).json({ error: 'Error fetching cron job settings' });
    }
});

app.put('/api/cron-jobs/:jobKey', adminLimiter, async (req, res) => {
    try {
        const { jobKey } = req.params;
        const { enabled } = req.body;
        if (!CRON_JOB_DEFINITIONS.some((def) => def.jobKey === jobKey)) {
            return res.status(404).json({ error: 'Unknown cron job' });
        }
        const db = client.db(DATABASE_NAME);
        await db.collection('Cron_Settings').updateOne(
            { jobKey },
            { $set: { jobKey, enabled: !!enabled, updatedAt: new Date() } },
            { upsert: true }
        );
        res.json({ jobKey, enabled: !!enabled });
    } catch (error) {
        res.status(500).json({ error: 'Error updating cron job setting' });
    }
});

app.post('/api/refresh-job', async (req, res) => {
    try {
        const result = await refreshJob();
        res.json({ message: 'Refresh job executed successfully', result });
    } catch (error) {
        console.error('Refresh Job Error:', error);
        res.status(500).json({ error: 'Refresh job failed', details: error.message });
    }
});

app.post('/api/sunday-reminder-job', async (req, res) => {
    try {
        const result = await sundayReminder();
        res.json({ message: 'Sunday reminder sent successfully', result });
    } catch (error) {
        console.error('Sunday Reminder Job Error:', error);
        res.status(500).json({ error: 'Sunday reminder failed', details: error.message });
    }
});

app.post('/api/broadcast', adminLimiter, async (req, res) => {
    const { message, phoneNumbers } = req.body;
    if (!message?.trim()) return res.status(400).json({ error: 'Message is required' });
    if (!Array.isArray(phoneNumbers) || phoneNumbers.length === 0)
        return res.status(400).json({ error: 'No recipients selected' });

    const validNumbers = phoneNumbers.filter(n => typeof n === 'string' && n.trim());
    if (validNumbers.length === 0)
        return res.status(400).json({ error: 'No valid phone numbers provided' });

    try {
        const results = await Promise.allSettled(
            validNumbers.map(n => twilioClient.messages.create({
                body: message.trim(),
                from: '+18334966404',
                to: n.trim(),
            }))
        );

        const sent = results.filter(r => r.status === 'fulfilled').length;
        const failed = results.filter(r => r.status === 'rejected').length;
        console.log(`Broadcast sent: ${sent} succeeded, ${failed} failed`);
        res.json({ sent, failed });
    } catch (error) {
        console.error('Broadcast error:', error);
        res.status(500).json({ error: 'Broadcast failed', details: error.message });
    }
});

app.post('/api/report-issue', async (req, res) => {
    const { username, description } = req.body;
    const database = client.db(DATABASE_NAME);
    const collection = database.collection("Reports");
    const document = {
        username: username,
        createdAt: new Date(),
        description: description,
    };

    try {
        const result = await collection.insertOne(document);
        console.log(`Issue reported: ${result.insertedId}`);
        res.json({ success: true });
    } catch (error) {
        console.log(error)
        res.status(500).json({ error: 'Error fetching data from MongoDB' });
    }
})

app.post('/api/close-report', async (req, res) => {
    const { id } = req.body;
    const database = client.db(DATABASE_NAME);
    const collection = database.collection("Reports");
    const filter = { _id: new ObjectId(id) };
    try {
        await collection.deleteOne(filter);
        console.log(`Report closed: ${id}`);
        res.json({ success: true });
    } catch (error) {
        console.log(error)
        res.status(500).json({ error: 'Error fetching data from MongoDB' });
    }
})

app.get('/api/get-reports', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const data = await db.collection('Reports').find({}).toArray();
        return res.json(data);
    } catch (error) {
        console.log(error)
        res.status(500).json({ error: 'Error fetching data from MongoDB' });
    }
});

app.get('/api/reports/count', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const count = await db.collection('Reports').countDocuments();
        res.json({ count });
    } catch (error) {
        res.status(500).json({ error: 'Error fetching report count' });
    }
});

app.post('/api/update-pick-history', async (req, res) => {
    const { id, result, season } = req.body;
    try {
        const db = client.db(DATABASE_NAME);
        const update = {};
        if (result !== undefined) update.result = parseInt(result, 10);
        if (season !== undefined) update.season = season;
        if (Object.keys(update).length === 0) return res.status(400).json({ error: 'No fields to update' });
        await db.collection('Picks_History').updateOne({ _id: new ObjectId(id) }, { $set: update });
        invalidateWorstBeatsCache();
        res.json({ success: true });
    } catch (error) {
        console.log(error)
        res.status(500).json({ error: 'Error updating pick history' });
    }
})

app.delete('/api/picks/:id', adminLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const db = client.db(DATABASE_NAME);
        await db.collection('Picks').deleteOne({ _id: new ObjectId(id) });
        res.json({ success: true });
    } catch (error) {
        console.error('Error deleting pick:', error);
        res.status(500).json({ error: 'Error deleting pick' });
    }
});

app.delete('/api/picks-history/:id', adminLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const db = client.db(DATABASE_NAME);
        await db.collection('Picks_History').deleteOne({ _id: new ObjectId(id) });
        invalidateWorstBeatsCache();
        res.json({ success: true });
    } catch (error) {
        console.error('Error deleting pick history:', error);
        res.status(500).json({ error: 'Error deleting pick history' });
    }
});

app.delete('/api/picks-history', adminLimiter, async (req, res) => {
    try {
        const { ids } = req.body;
        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ error: 'ids array is required' });
        }
        const db = client.db(DATABASE_NAME);
        const objectIds = ids.map(id => new ObjectId(id));
        const result = await db.collection('Picks_History').deleteMany({ _id: { $in: objectIds } });
        invalidateWorstBeatsCache();
        res.json({ success: true, deletedCount: result.deletedCount });
    } catch (error) {
        console.error('Error bulk deleting pick history:', error);
        res.status(500).json({ error: 'Error bulk deleting pick history' });
    }
});

app.post('/api/admin/picks-history', adminLimiter, async (req, res) => {
    try {
        const { username, gameId, homeTeam, awayTeam, type, value, text, season, week, result } = req.body;
        if (!username || !type || !text) {
            return res.status(400).json({ error: 'username, type, and text are required' });
        }
        const db = client.db(DATABASE_NAME);
        const doc = {
            username,
            gameId: gameId || null,
            homeTeam: homeTeam || null,
            awayTeam: awayTeam || null,
            type,
            value: value !== undefined && value !== "" ? Number(value) : null,
            text,
            season: season !== undefined && season !== "" ? season : null,
            week: week !== undefined && week !== "" ? Number(week) : null,
            result: result !== undefined && result !== "" ? Number(result) : null,
            createdAt: new Date(),
        };
        const inserted = await db.collection('Picks_History').insertOne(doc);
        invalidateWorstBeatsCache();
        res.json({ success: true, id: inserted.insertedId });
    } catch (error) {
        console.error('Error creating picks history:', error);
        res.status(500).json({ error: 'Error creating picks history' });
    }
});

app.post('/api/admin/picks', adminLimiter, async (req, res) => {
    try {
        const { username, gameId, homeTeam, awayTeam, type, value, text, season, week } = req.body;
        if (!username || !type || !gameId) {
            return res.status(400).json({ error: 'username, type, and gameId are required' });
        }
        const db = client.db(DATABASE_NAME);
        const filter = { username, type };
        const update = { $set: { username, gameId, homeTeam, awayTeam, type, value, text, season, week, createdAt: new Date() } };
        await db.collection('Picks').updateOne(filter, update, { upsert: true });
        res.json({ success: true });
    } catch (error) {
        console.error('Error creating pick:', error);
        res.status(500).json({ error: 'Error creating pick' });
    }
});

app.post('/api/remove-pick', async (req, res) => {
    const { gameId, pickType, username, text } = req.body;
    if (!pickType || !gameId || !text || !username) {
        return res.status(400).json({ error: 'Missing required fields' });
    }

    try {
        const db = client.db(DATABASE_NAME);
        const picksCollection = db.collection('Picks');
        const filter = { username: username, type: pickType };
        const existingPick = await picksCollection.findOne(filter);
        if (existingPick && existingPick.gameId === gameId && existingPick.text === text) {
            await picksCollection.deleteOne(filter);
            console.log(`Deleted pick for username: ${username}, type: ${pickType}, text: ${text}`);
            return res.status(200).json({ message: 'Pick deleted as it matched the existing entry' });
        }

        res.json({ success: true });
    } catch (error) {
        console.error('Error removing pick:', error);
    }
})

app.post('/api/submit-picks', submitLimiter, async (req, res) => {
    const { username, homeTeam, awayTeam, type, gameId, value, text } = req.body;
    if (!username || !homeTeam || !awayTeam || !type || !gameId || !value || !text) {
        return res.status(400).json({ error: 'Missing required fields' });
    }

    const VALID_TYPES = ['favorite', 'dog', 'over', 'under', 'gotw'];
    if (!VALID_TYPES.includes(type)) {
        return res.status(400).json({ error: 'Invalid pick type' });
    }

    try {
        const db = client.db(DATABASE_NAME);
        const picksCollection = db.collection('Picks');
        const gamesCollection = db.collection('Games');

        // Validate the target game exists and hasn't started
        let targetGame;
        try {
            targetGame = await gamesCollection.findOne({ gameId: gameId });
        } catch (_) { /* invalid gameId */ }
        if (!targetGame) return res.status(400).json({ error: 'Game not found' });
        if (new Date(targetGame.commence_time) <= new Date()) {
            return res.status(400).json({ error: 'That game has already started — pick is locked' });
        }

        const config = await db.collection('Config').findOne({ _id: 'current' });
        const season = config?.season ?? null;
        const filter = { username: username, type: type };
        const existingPick = await picksCollection.findOne(filter);

        // If the user already has a pick of this type in a started game, block the change
        if (existingPick && existingPick.gameId !== gameId) {
            let existingGame;
            try {
                existingGame = await gamesCollection.findOne({ gameId: existingPick.gameId });
            } catch (_) { /* ignore */ }
            if (existingGame && new Date(existingGame.commence_time) <= new Date()) {
                return res.status(400).json({ error: `Your ${type} pick is locked — that game has already started` });
            }
        }

        if (existingPick && existingPick.gameId === gameId && existingPick.text === text) {
            await picksCollection.deleteOne(filter);
            console.log(`Deleted pick for username: ${username}, type: ${type}, text: ${text}`);
            return res.status(200).json({ message: 'Pick deleted as it matched the existing entry' });
        }

        const update = {
            $set: {
                gameId: gameId,
                homeTeam: homeTeam,
                awayTeam: awayTeam,
                text: text,
                value: value,
                username: username,
                type: type,
                createdAt: new Date(),
                season: season
            },
            // A (re)locked pick has a brand-new locked-in line, so clear any prior
            // odds-alert dedupe state — a fresh favorable shift should be alertable again.
            $unset: { oddsAlertSent: "", oddsAlertSentAt: "" }
        };

        const options = { upsert: true };
        const result = await picksCollection.updateOne(filter, update, options);
        if (result.upsertedCount > 0) {
            console.log(`Inserted new pick for username: ${username}, type: ${type}, text: ${text}`);
        } else if (result.matchedCount > 0) {
            console.log(`Updated pick for username: ${username}, type: ${type}, text: ${text}`);
        }

        res.json({ success: true });
    } catch (error) {
        console.error('Error updating/inserting pick:', error);
    }
});

app.get('/api/get-weekly-picks', async (req, res) => {
    try {
        const { username } = req.query;
        const db = client.db(DATABASE_NAME);
        let data;
        if (username) {
            data = await db.collection('Picks').find({ username: username }).toArray();
        } else {
            data = await db.collection('Picks').find({}).toArray();
        }

        res.json(data);
    } catch (error) {
        console.log(error)
        res.status(500).json({ error: 'Error fetching data from MongoDB' });
    }
});

app.get('/api/injuries', async (req, res) => {
    try {
        const { home, away, commenceTime } = req.query;
        if (!home || !away) return res.status(400).json({ error: 'home and away team names are required' });
        const db = client.db(DATABASE_NAME);
        const teamIds = await db.collection('Team_IDs').find({ team: { $in: [home, away] } }).toArray();
        const idMap = {};
        for (const t of teamIds) idMap[t.team] = t.espnId;

        const computeTTL = () => {
            if (!commenceTime) return 4 * 60 * 60 * 1000; // default 4h
            const msUntilGame = new Date(commenceTime).getTime() - Date.now();
            if (msUntilGame <= 24 * 60 * 60 * 1000) return 30 * 60 * 1000;       // game day: 30 min
            if (msUntilGame <= 3 * 24 * 60 * 60 * 1000) return 2 * 60 * 60 * 1000; // within 3 days: 2h
            return 6 * 60 * 60 * 1000;                                              // > 3 days: 6h
        };
        const CACHE_TTL_MS = computeTTL();
        const INJURY_STATUSES = new Set(['Out', 'Doubtful', 'Questionable', 'Probable', 'IR', 'PUP', 'NFI', 'Suspended']);
        const cache = db.collection('Injury_Cache');

        const fetchInjuries = async (teamName) => {
            const espnId = idMap[teamName];
            if (!espnId) return [];

            // Check cache first
            const cached = await cache.findOne({ team: teamName });
            if (cached && (Date.now() - new Date(cached.cachedAt).getTime()) < CACHE_TTL_MS) {
                return cached.injuries;
            }

            try {
                const listJson = await fetch(
                    `https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/teams/${espnId}/injuries?limit=100`
                ).then(r => r.json());

                const refs = (listJson.items || []).map(i => i['$ref']).filter(Boolean);
                if (refs.length === 0) {
                    await cache.updateOne({ team: teamName }, { $set: { team: teamName, injuries: [], cachedAt: new Date() } }, { upsert: true });
                    return [];
                }

                const details = await Promise.all(
                    refs.map(ref => fetch(ref).then(r => r.json()).catch(() => null))
                );

                const injured = details.filter(d => d && INJURY_STATUSES.has(d.status));

                const athletes = await Promise.all(
                    injured.map(d => {
                        const ref = d.athlete?.['$ref'];
                        return ref ? fetch(ref).then(r => r.json()).catch(() => null) : Promise.resolve(null);
                    })
                );

                const STATUS_ORDER = { "IR": 0, "Out": 1, "Doubtful": 2, "Questionable": 3, "Probable": 4 };
                const injuries = injured.map((inj, i) => ({
                    name: athletes[i]?.displayName ?? '—',
                    position: athletes[i]?.position?.abbreviation ?? '—',
                    status: inj.status ?? '—',
                    type: inj.details?.type ?? '—',
                })).sort((a, b) => (STATUS_ORDER[a.status] ?? 99) - (STATUS_ORDER[b.status] ?? 99));

                await cache.updateOne(
                    { team: teamName },
                    { $set: { team: teamName, injuries, cachedAt: new Date() } },
                    { upsert: true }
                );

                return injuries;
            } catch {
                // On ESPN failure return stale cache if available
                return cached?.injuries ?? [];
            }
        };

        const [homeInjuries, awayInjuries] = await Promise.all([
            fetchInjuries(home),
            fetchInjuries(away),
        ]);

        res.json({ home: homeInjuries, away: awayInjuries });
    } catch (error) {
        console.error('Error fetching injuries:', error);
        res.status(500).json({ error: 'Error fetching injuries' });
    }
});

const STATS_WANTED = [
    // section, label, category, statName
    { section: 'Offense', label: 'Points/G',        cat: 'passing',               stat: 'totalPointsPerGame' },
    { section: 'Offense', label: 'Total Yds/G',     cat: 'passing',               stat: 'netYardsPerGame' },
    { section: 'Offense', label: 'Pass Yds/G',      cat: 'passing',               stat: 'netPassingYardsPerGame' },
    { section: 'Offense', label: 'Rush Yds/G',      cat: 'rushing',               stat: 'rushingYardsPerGame' },
    { section: 'Offense', label: 'Yds/Rush',        cat: 'rushing',               stat: 'yardsPerRushAttempt' },
    { section: 'Offense', label: 'QB Rating',       cat: 'passing',               stat: 'QBRating' },
    { section: 'Offense', label: 'Cmp %',           cat: 'passing',               stat: 'completionPct' },
    { section: 'Offense', label: 'Yds/Attempt',     cat: 'passing',               stat: 'yardsPerPassAttempt' },
    { section: 'Offense', label: 'Pass TDs',        cat: 'passing',               stat: 'passingTouchdowns' },
    { section: 'Offense', label: 'Interceptions',   cat: 'passing',               stat: 'interceptions' },
    { section: 'Offense', label: 'Sacks Allowed',   cat: 'passing',               stat: 'sacks' },
    { section: 'Offense', label: 'Rush TDs',        cat: 'rushing',               stat: 'rushingTouchdowns' },
    { section: 'Offense', label: 'Total TDs',       cat: 'passing',               stat: 'totalTouchdowns' },
    { section: 'Defense', label: 'Sacks',           cat: 'defensive',             stat: 'sacks' },
    { section: 'Defense', label: 'Interceptions',   cat: 'defensiveInterceptions',stat: 'interceptions' },
    { section: 'Defense', label: 'Passes Def.',     cat: 'defensive',             stat: 'passesDefended' },
    { section: 'Defense', label: 'TFL',             cat: 'defensive',             stat: 'tacklesForLoss' },
    { section: 'Defense', label: 'Forced Fumbles',  cat: 'general',               stat: 'fumblesForced' },
];

app.get('/api/stats', async (req, res) => {
    try {
        const { home, away } = req.query;
        if (!home || !away) return res.status(400).json({ error: 'home and away team names are required' });
        const db = client.db(DATABASE_NAME);

        const teamIds = await db.collection('Team_IDs').find({ team: { $in: [home, away] } }).toArray();
        const idMap = {};
        for (const t of teamIds) idMap[t.team] = t.espnId;

        const config = await db.collection('Config').findOne({ _id: 'current' });
        const season = config?.season ?? 2026;
        const cache = db.collection('Stats_Cache');

        const fetchStats = async (teamName) => {
            const espnId = idMap[teamName];
            if (!espnId) return [];

            const cached = await cache.findOne({ team: teamName });
            if (cached) return cached.data;

            try {
                const json = await fetch(
                    `https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/seasons/${season}/types/2/teams/${espnId}/statistics`
                ).then(r => r.json());

                // Build flat map: category -> statName -> {displayValue, rank}
                const statMap = {};
                for (const cat of (json.splits?.categories || [])) {
                    statMap[cat.name] = {};
                    for (const s of (cat.stats || [])) {
                        statMap[cat.name][s.name] = { displayValue: s.displayValue, rank: s.rank };
                    }
                }

                const data = STATS_WANTED.map(w => ({
                    section: w.section,
                    label: w.label,
                    displayValue: statMap[w.cat]?.[w.stat]?.displayValue ?? '—',
                    rank: statMap[w.cat]?.[w.stat]?.rank ?? null,
                }));

                await cache.updateOne(
                    { team: teamName },
                    { $set: { team: teamName, data, cachedAt: new Date() } },
                    { upsert: true }
                );

                return data;
            } catch {
                return cached?.data ?? [];
            }
        };

        const [homeData, awayData] = await Promise.all([fetchStats(home), fetchStats(away)]);
        res.json({ home: homeData, away: awayData });
    } catch (error) {
        console.error('Error fetching stats:', error);
        res.status(500).json({ error: 'Error fetching stats' });
    }
});

app.get('/api/ats', async (req, res) => {
    try {
        const { home, away, homeSpread, awaySpread } = req.query;
        if (!home || !away) return res.status(400).json({ error: 'home and away team names are required' });
        const db = client.db(DATABASE_NAME);

        const teamIds = await db.collection('Team_IDs').find({ team: { $in: [home, away] } }).toArray();
        const idMap = {};
        for (const t of teamIds) idMap[t.team] = t.espnId;

        const config = await db.collection('Config').findOne({ _id: 'current' });
        const season = config?.season ?? 2026;
        const cache = db.collection('ATS_Cache');

        const fetchAts = async (teamName) => {
            const espnId = idMap[teamName];
            if (!espnId) return null;

            const cached = await cache.findOne({ team: teamName });
            if (cached) return cached.data;

            try {
                const json = await fetch(
                    `https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/seasons/${season}/types/2/teams/${espnId}/ats`
                ).then(r => r.json());

                const data = json.items || [];
                await cache.updateOne(
                    { team: teamName },
                    { $set: { team: teamName, data, cachedAt: new Date() } },
                    { upsert: true }
                );
                return data;
            } catch {
                return cached?.data ?? null;
            }
        };

        const [homeAts, awayAts] = await Promise.all([fetchAts(home), fetchAts(away)]);
        res.json({ home: homeAts, away: awayAts });
    } catch (error) {
        console.error('Error fetching ATS:', error);
        res.status(500).json({ error: 'Error fetching ATS' });
    }
});

app.get('/api/depthchart', async (req, res) => {
    try {
        const { home, away, commenceTime } = req.query;
        if (!home || !away) return res.status(400).json({ error: 'home and away team names are required' });
        const db = client.db(DATABASE_NAME);

        const teamIds = await db.collection('Team_IDs').find({ team: { $in: [home, away] } }).toArray();
        const idMap = {};
        for (const t of teamIds) idMap[t.team] = t.espnId;

        const config = await db.collection('Config').findOne({ _id: 'current' });
        const season = config?.season ?? 2026;

        const computeTTL = () => {
            if (!commenceTime) return 4 * 60 * 60 * 1000;
            const msUntilGame = new Date(commenceTime).getTime() - Date.now();
            if (msUntilGame <= 24 * 60 * 60 * 1000) return 30 * 60 * 1000;
            if (msUntilGame <= 3 * 24 * 60 * 60 * 1000) return 2 * 60 * 60 * 1000;
            return 6 * 60 * 60 * 1000;
        };
        const CACHE_TTL_MS = computeTTL();
        const cache = db.collection('DepthChart_Cache');

        const fetchDepthChart = async (teamName) => {
            const espnId = idMap[teamName];
            if (!espnId) return [];

            const cached = await cache.findOne({ team: teamName });
            if (cached && (Date.now() - new Date(cached.cachedAt).getTime()) < CACHE_TTL_MS) {
                return cached.data;
            }

            try {
                const dcJson = await fetch(
                    `https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/seasons/${season}/teams/${espnId}/depthcharts`
                ).then(r => r.json());

                // Collect starter athlete refs grouped by formation
                const formations = [];
                for (const item of (dcJson.items || [])) {
                    const positions = [];
                    for (const [posKey, posData] of Object.entries(item.positions || {})) {
                        const abbr = posData.position?.abbreviation ?? '—';
                        if (posKey === 'wr') {
                            // Group by slot, take ranks 1-3 per slot → all shown as WR
                            const bySlot = {};
                            for (const a of (posData.athletes || [])) {
                                if (!a.athlete?.['$ref'] || a.rank > 3) continue;
                                if (!bySlot[a.slot]) bySlot[a.slot] = [];
                                bySlot[a.slot].push(a);
                            }
                            const slots = Object.keys(bySlot).map(Number).sort((a, b) => a - b);
                            slots.forEach((slot) => {
                                bySlot[slot].sort((a, b) => a.rank - b.rank).forEach(a => {
                                    positions.push({
                                        positionAbbr: 'WR',
                                        athleteRef: a.athlete['$ref'],
                                        rank: a.rank,
                                    });
                                });
                            });
                        } else {
                            const starters = posData.athletes?.filter(a => a.rank <= 2 && a.athlete?.['$ref']) ?? [];
                            starters.sort((a, b) => a.rank - b.rank).forEach(a => {
                                positions.push({
                                    positionAbbr: abbr,
                                    athleteRef: a.athlete['$ref'],
                                    rank: a.rank,
                                });
                            });
                        }
                    }
                    // Normalize ESPN formation names to readable labels
                    const rawName = (item.name || '').toLowerCase();
                    let label;
                    if (rawName.includes('special')) label = 'Special Teams';
                    else if (rawName.match(/\d(wr|te|rb|hb)/i) || rawName.includes('offense') || rawName.includes('shotgun') || rawName.includes('pistol') || rawName.includes('i-form') || rawName.includes('wildcat')) label = 'Offense';
                    else label = 'Defense';

                    if (positions.length) formations.push({ name: label, positions });
                }

                // Batch-resolve unique athlete refs
                const allRefs = [...new Set(formations.flatMap(f => f.positions.map(p => p.athleteRef)))];
                const athleteMap = {};
                await Promise.all(allRefs.map(async ref => {
                    const a = await fetch(ref).then(r => r.json()).catch(() => null);
                    if (a) athleteMap[ref] = a.displayName ?? a.fullName ?? '—';
                }));

                const data = formations.map(f => ({
                    name: f.name,
                    positions: f.positions.map(p => ({
                        position: p.positionAbbr,
                        player: athleteMap[p.athleteRef] ?? '—',
                        rank: p.rank,
                    })),
                }));

                // Merge formations with the same label, deduplicating by position+rank
                const ORDER = { 'Offense': 0, 'Defense': 1, 'Special Teams': 2 };
                const merged = [];
                const seen = {};
                for (const f of data) {
                    if (!seen[f.name]) {
                        seen[f.name] = { name: f.name, positions: [], posSet: new Set() };
                        merged.push(seen[f.name]);
                    }
                    for (const p of f.positions) {
                        const key = `${p.position}__${p.rank}`;
                        if (!seen[f.name].posSet.has(key)) {
                            seen[f.name].posSet.add(key);
                            seen[f.name].positions.push(p);
                        }
                    }
                }
                const OFFENSE_POS_ORDER = ['QB','RB','HB','FB','WR','TE','LT','LG','C','RG','RT'];
                const sortedData = merged
                    .map(({ posSet, ...rest }) => {
                        if (rest.name === 'Offense') {
                            rest.positions = rest.positions.slice().sort((a, b) => {
                                const ai = OFFENSE_POS_ORDER.indexOf(a.position);
                                const bi = OFFENSE_POS_ORDER.indexOf(b.position);
                                if (ai !== bi) return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
                                return a.rank - b.rank;
                            });
                        } else {
                            // For defense/special teams, sort by position then rank
                            rest.positions = rest.positions.slice().sort((a, b) =>
                                a.position.localeCompare(b.position) || a.rank - b.rank
                            );
                        }
                        return rest;
                    })
                    .sort((a, b) => (ORDER[a.name] ?? 99) - (ORDER[b.name] ?? 99));

                await cache.updateOne(
                    { team: teamName },
                    { $set: { team: teamName, data: sortedData, cachedAt: new Date() } },
                    { upsert: true }
                );

                return sortedData;
            } catch {
                return cached?.data ?? [];
            }
        };

        const [homeData, awayData] = await Promise.all([
            fetchDepthChart(home),
            fetchDepthChart(away),
        ]);

        res.json({ home: homeData, away: awayData });
    } catch (error) {
        console.error('Error fetching depth chart:', error);
        res.status(500).json({ error: 'Error fetching depth chart' });
    }
});

// Resolves a city (optionally scoped by country, e.g. for international/neutral-site
// games) to lat/lon/timezone via Open-Meteo's geocoding API. Results are cached
// indefinitely since a city's coordinates/timezone never change.
async function resolveCityGeocode(db, city, country) {
    const geocodeCache = db.collection('Geocode_Cache');
    const key = `${city}__${country || ''}`.toLowerCase();

    const cached = await geocodeCache.findOne({ key });
    if (cached) return cached.data;

    const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
    url.searchParams.set('name', city);
    url.searchParams.set('count', '10');
    url.searchParams.set('language', 'en');
    url.searchParams.set('format', 'json');

    const geoRes = await fetch(url.toString()).then(r => r.json());
    const results = geoRes.results || [];
    const match = country
        ? (results.find(r => r.country?.toLowerCase() === country.toLowerCase()) || results[0])
        : results[0];
    if (!match) return null;

    const data = { latitude: match.latitude, longitude: match.longitude, timezone: match.timezone };
    await geocodeCache.updateOne({ key }, { $set: { key, data, cachedAt: new Date() } }, { upsert: true });
    return data;
}

app.get('/api/geocode', async (req, res) => {
    try {
        const { city, country } = req.query;
        if (!city) return res.status(400).json({ error: 'city is required' });
        const db = client.db(DATABASE_NAME);
        const geocoded = await resolveCityGeocode(db, city, country);
        if (!geocoded) return res.status(404).json({ error: `Could not resolve coordinates for city "${city}"` });
        res.json(geocoded);
    } catch (error) {
        console.error('Error geocoding city:', error);
        res.status(500).json({ error: 'Error geocoding city' });
    }
});

app.get('/api/weather', async (req, res) => {
    try {
        const { city, country, date, commenceTime } = req.query;
        let { lat, lon, timezone } = req.query;
        if (!city || !date) {
            return res.status(400).json({ error: 'city and date are required' });
        }

        const db = client.db(DATABASE_NAME);

        // Back-compat: lat/lon/timezone can still be passed explicitly, but the
        // default path geocodes the actual game site (city/country) so neutral-site
        // and international games get accurate coordinates instead of guessing.
        if (!lat || !lon || !timezone) {
            const geocoded = await resolveCityGeocode(db, city, country);
            if (!geocoded) {
                return res.status(400).json({ error: `Could not resolve coordinates for city "${city}"` });
            }
            lat = geocoded.latitude;
            lon = geocoded.longitude;
            timezone = timezone || geocoded.timezone;
        }

        const cache = db.collection('Weather_Cache');
        const cacheKey = `${city}__${country || ''}__${date}`;

        const computeTTL = () => {
            if (!commenceTime) return 2 * 60 * 60 * 1000; // default 2h
            const msUntilGame = new Date(commenceTime).getTime() - Date.now();
            if (msUntilGame <= 24 * 60 * 60 * 1000) return 30 * 60 * 1000;        // game day: 30 min
            if (msUntilGame <= 3 * 24 * 60 * 60 * 1000) return 2 * 60 * 60 * 1000; // within 3 days: 2h
            return 6 * 60 * 60 * 1000;                                              // > 3 days: 6h
        };
        const CACHE_TTL_MS = computeTTL();

        const cached = await cache.findOne({ key: cacheKey });
        if (cached && (Date.now() - new Date(cached.cachedAt).getTime()) < CACHE_TTL_MS) {
            return res.json(cached.data);
        }

        const url = new URL('https://api.open-meteo.com/v1/forecast');
        url.searchParams.set('latitude', lat);
        url.searchParams.set('longitude', lon);
        url.searchParams.set('hourly', 'temperature_2m,precipitation_probability,windspeed_10m');
        url.searchParams.set('timezone', timezone);
        url.searchParams.set('start_date', date);
        url.searchParams.set('end_date', date);
        url.searchParams.set('temperature_unit', 'fahrenheit');

        const weatherRes = await fetch(url.toString()).then(r => r.json());
        const { time, temperature_2m, precipitation_probability, windspeed_10m } = weatherRes.hourly;

        const data = time.map((t, i) => ({
            time: t,
            temperature: temperature_2m[i],
            precipitation: precipitation_probability[i],
            wind: windspeed_10m[i],
        }));

        await cache.updateOne(
            { key: cacheKey },
            { $set: { key: cacheKey, data, cachedAt: new Date() } },
            { upsert: true }
        );

        res.json(data);
    } catch (error) {
        console.error('Error fetching weather:', error);
        res.status(500).json({ error: 'Error fetching weather' });
    }
});

// Public betting consensus (admin-only feature, gated client-side) — scrapes
// Covers.com's public consensus page for NFL (bets %, not just Sunday games,
// since the date is a plain URL path segment: /overall/YYYY-MM-DD). Cached
// aggressively (6h) in Mongo per-date since this is a scrape of a third-party
// site we don't want to hit on every page load.
const PUBLIC_BETTING_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

// Covers.com team logo filenames (e.g. .../new_logos/nfl/den.png) use the
// NFL's standard short codes, which map 1:1 to our app's full team names —
// far more reliable to key off than the "title" attribute text (e.g. Covers
// renders the Jets' title as "N.Y. Jets", LA Rams as just "la", etc).
const COVERS_ABBR_TO_TEAM = {
    ari: 'Arizona Cardinals', atl: 'Atlanta Falcons', bal: 'Baltimore Ravens', buf: 'Buffalo Bills',
    car: 'Carolina Panthers', chi: 'Chicago Bears', cin: 'Cincinnati Bengals', cle: 'Cleveland Browns',
    dal: 'Dallas Cowboys', den: 'Denver Broncos', det: 'Detroit Lions', gb: 'Green Bay Packers',
    hou: 'Houston Texans', ind: 'Indianapolis Colts', jac: 'Jacksonville Jaguars', kc: 'Kansas City Chiefs',
    lv: 'Las Vegas Raiders', la: 'Los Angeles Rams', lac: 'Los Angeles Chargers', mia: 'Miami Dolphins',
    min: 'Minnesota Vikings', ne: 'New England Patriots', no: 'New Orleans Saints', nyg: 'New York Giants',
    nyj: 'New York Jets', phi: 'Philadelphia Eagles', pit: 'Pittsburgh Steelers', sf: 'San Francisco 49ers',
    sea: 'Seattle Seahawks', tb: 'Tampa Bay Buccaneers', ten: 'Tennessee Titans', was: 'Washington Commanders',
};

async function scrapePublicBetting(date) {
    const url = `https://contests.covers.com/consensus/topconsensus/nfl/overall/${date}`;
    const html = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' },
    }).then(r => r.text());
    const $ = cheerio.load(html);
    const games = [];

    const abbrFromImg = ($el) => {
        const src = $el.find('img.covers-CoversConsensus-mainLogo').attr('src') || '';
        const match = src.match(/logos\/nfl\/([a-z0-9]+)\.(?:png|gif)/i);
        return match ? match[1].toLowerCase() : null;
    };

    $('table.shepherd-filter-scroll tbody tr').each((_, row) => {
        const $row = $(row);
        const $matchup = $row.find('td.covers-CoversConsensus-table--matchupColumn');
        if ($matchup.length === 0) return; // header row

        const awayAbbr = abbrFromImg($matchup.find('.covers-CoversConsensus-table--teamBlock'));
        const homeAbbr = abbrFromImg($matchup.find('.covers-CoversConsensus-table--teamBlock2'));
        const awayTeam = COVERS_ABBR_TO_TEAM[awayAbbr];
        const homeTeam = COVERS_ABBR_TO_TEAM[homeAbbr];
        if (!awayTeam || !homeTeam) return; // unrecognized abbreviation — skip rather than guess

        const pctCells = $row.find('.covers-CoversConsensus-consensusTable--low span, .covers-CoversConsensus-consensusTable--high span');
        const awayPickPct = pctCells.eq(0).text().trim();
        const homePickPct = pctCells.eq(1).text().trim();

        const cells = $row.find('td');
        const sidesCell = $(cells[3]);
        const picksCell = $(cells[4]);
        const [awaySpread, homeSpread] = sidesCell.html()?.split(/<br\s*\/?>/i).map(s => $('<div>').html(s).text().trim()) || [];
        const [awayPicks, homePicks] = picksCell.html()?.split(/<br\s*\/?>/i).map(s => $('<div>').html(s).text().trim()) || [];

        games.push({
            awayTeam, homeTeam,
            awayPickPct, homePickPct,
            awaySpread, homeSpread,
            awayPicks, homePicks,
        });
    });

    return games;
}

// Companion Covers.com page — public Over/Under consensus — same table shape
// as the spread consensus page, keyed off the same team-abbreviation logos,
// just with "X % Over" / "Y % Under" text instead of raw percentages and a
// "Total" (the over/under line) column instead of a spread column.
async function scrapeOverUnderConsensus(date) {
    const url = `https://contests.covers.com/consensus/topoverunderconsensus/nfl/overall/${date}`;
    const html = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' },
    }).then(r => r.text());
    const $ = cheerio.load(html);
    const games = [];

    const abbrFromImg = ($el) => {
        const src = $el.find('img.covers-CoversConsensus-mainLogo').attr('src') || '';
        const match = src.match(/logos\/nfl\/([a-z0-9]+)\.(?:png|gif)/i);
        return match ? match[1].toLowerCase() : null;
    };

    $('table.responsive tbody tr').each((_, row) => {
        const $row = $(row);
        const $matchup = $row.find('td.covers-CoversConsensus-table--matchupColumn');
        if ($matchup.length === 0) return; // header row

        const awayAbbr = abbrFromImg($matchup.find('.covers-CoversConsensus-table--teamBlock'));
        const homeAbbr = abbrFromImg($matchup.find('.covers-CoversConsensus-table--teamBlock2'));
        const awayTeam = COVERS_ABBR_TO_TEAM[awayAbbr];
        const homeTeam = COVERS_ABBR_TO_TEAM[homeAbbr];
        if (!awayTeam || !homeTeam) return;

        const highText = $row.find('.covers-CoversConsensus-consensusTable--high span').text().trim(); // e.g. "71 % Over"
        const lowText = $row.find('.covers-CoversConsensus-consensusTable--low span').text().trim(); // e.g. "29 % Under"
        const parseSide = (text) => {
            const match = text.match(/(\d+)\s*%\s*(Over|Under)/i);
            return match ? { pct: `${match[1]}%`, side: match[2] } : null;
        };
        const high = parseSide(highText);
        const low = parseSide(lowText);
        const overPct = high?.side === 'Over' ? high.pct : low?.pct;
        const underPct = high?.side === 'Under' ? high.pct : low?.pct;

        const cells = $row.find('td');
        const total = $(cells[3]).text().trim();
        const picksCell = $(cells[4]);
        const [overPicks, underPicks] = picksCell.html()?.split(/<br\s*\/?>/i).map(s => $('<div>').html(s).text().trim()) || [];

        games.push({ awayTeam, homeTeam, total, overPct, underPct, overPicks, underPicks });
    });

    return games;
}

app.get('/api/public-betting', async (req, res) => {
    try {
        const date = req.query.date || new Date().toISOString().slice(0, 10);
        const db = client.db(DATABASE_NAME);
        const cache = db.collection('Public_Betting_Cache');

        const cached = await cache.findOne({ key: date });
        // Guard against pre-O/U-feature cache entries (schema version bump) —
        // without this, a 6h-fresh cached entry from before this field existed
        // would silently hide over/under data for the rest of its TTL window.
        const cachedHasOverUnder = Array.isArray(cached?.data) && (cached.data.length === 0 || cached.data.some(g => g.overPct != null));
        if (cached && cachedHasOverUnder && (Date.now() - new Date(cached.cachedAt).getTime()) < PUBLIC_BETTING_CACHE_TTL_MS) {
            return res.json(cached.data);
        }

        try {
            const [spreadGames, overUnderGames] = await Promise.all([
                scrapePublicBetting(date),
                scrapeOverUnderConsensus(date),
            ]);
            const ouByMatchup = new Map(overUnderGames.map(g => [`${g.awayTeam}|${g.homeTeam}`, g]));
            const data = spreadGames.map(g => {
                const ou = ouByMatchup.get(`${g.awayTeam}|${g.homeTeam}`);
                return ou
                    ? { ...g, total: ou.total, overPct: ou.overPct, underPct: ou.underPct, overPicks: ou.overPicks, underPicks: ou.underPicks }
                    : g;
            });
            await cache.updateOne(
                { key: date },
                { $set: { key: date, data, cachedAt: new Date() } },
                { upsert: true }
            );
            res.json(data);
        } catch (scrapeError) {
            console.error('Error scraping public betting consensus:', scrapeError);
            // Fall back to stale cache rather than erroring out the game list.
            if (cached) return res.json(cached.data);
            res.json([]);
        }
    } catch (error) {
        console.error('Error fetching public betting consensus:', error);
        res.status(500).json({ error: 'Error fetching public betting consensus' });
    }
});

app.get('/api/team-ids', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const docs = await db.collection('Team_IDs').find({}).sort({ team: 1 }).toArray();
        res.json(docs);
    } catch (error) {
        console.error('Error fetching team IDs:', error);
        res.status(500).json({ error: 'Error fetching team IDs' });
    }
});

app.put('/api/team-ids/:team', adminLimiter, async (req, res) => {
    try {
        const { team } = req.params;
        const { espnId } = req.body;
        if (!espnId) return res.status(400).json({ error: 'espnId is required' });
        const db = client.db(DATABASE_NAME);
        await db.collection('Team_IDs').updateOne(
            { team },
            { $set: { espnId: String(espnId) } },
            { upsert: true }
        );
        res.json({ success: true });
    } catch (error) {
        console.error('Error updating team ID:', error);
        res.status(500).json({ error: 'Error updating team ID' });
    }
});

app.get('/api/records', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const docs = await db.collection('Team_Records').find({}).toArray();
        const map = {};
        for (const doc of docs) map[doc.team] = doc.record;
        res.json(map);
    } catch (error) {
        console.error('Error fetching records:', error);
        res.status(500).json({ error: 'Error fetching records' });
    }
});

app.get('/api/records/all', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const docs = await db.collection('Team_Records').find({}).sort({ team: 1 }).toArray();
        res.json(docs);
    } catch (error) {
        console.error('Error fetching all records:', error);
        res.status(500).json({ error: 'Error fetching all records' });
    }
});

app.put('/api/records/:team', adminLimiter, async (req, res) => {
    try {
        const team = decodeURIComponent(req.params.team);
        const { record } = req.body;
        if (!record) return res.status(400).json({ error: 'record is required' });
        const db = client.db(DATABASE_NAME);
        await db.collection('Team_Records').updateOne(
            { team },
            { $set: { team, record, updatedAt: new Date() } },
            { upsert: true }
        );
        res.json({ success: true });
    } catch (error) {
        console.error('Error updating record:', error);
        res.status(500).json({ error: 'Error updating record' });
    }
});

app.get('/api/leaderboard', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const config = await db.collection('Config').findOne({ _id: 'current' });
        const season = req.query.season || config?.season;
        const filter = season ? { season } : {};

        const picks = await db.collection('Picks_History').find(filter).toArray();

        const userTotals = {};
        const userGotwWins = {};
        const userZeroWeeks = {};
        const userPerfectWeeks = {};
        const userWinningWeeks = {};
        const userRecord = {};
        const perfectScore = parseInt(season) >= 2026 ? 5 : 4;
        const worstScore = parseInt(season) >= 2026 ? -5 : -4;

        // Group picks by user then by week to compute weekly stats
        const byUserWeek = {};
        for (const pick of picks) {
            if (!userTotals[pick.username]) userTotals[pick.username] = 0;
            userTotals[pick.username] += pick.result || 0;

            if (pick.result === 1 || pick.result === -1 || pick.result === 0) {
                if (!userRecord[pick.username]) userRecord[pick.username] = { wins: 0, losses: 0, pushes: 0 };
                if (pick.result === 1) userRecord[pick.username].wins++;
                else if (pick.result === -1) userRecord[pick.username].losses++;
                else userRecord[pick.username].pushes++;
            }

            if (pick.type === 'gotw' && (pick.result || 0) > 0) {
                userGotwWins[pick.username] = (userGotwWins[pick.username] || 0) + 1;
            }

            const key = `${pick.username}||${pick.week}`;
            if (!byUserWeek[key]) byUserWeek[key] = 0;
            byUserWeek[key] += pick.result || 0;
        }

        for (const [key, weekTotal] of Object.entries(byUserWeek)) {
            const username = key.split('||')[0];
            if (weekTotal === worstScore) {
                userZeroWeeks[username] = (userZeroWeeks[username] || 0) + 1;
            }
            if (weekTotal === perfectScore) {
                userPerfectWeeks[username] = (userPerfectWeeks[username] || 0) + 1;
            }
            if (weekTotal > 0) {
                userWinningWeeks[username] = (userWinningWeeks[username] || 0) + 1;
            }
        }

        const users = await db.collection('User_Details').find({}).project({ username: 1, displayName: 1, donationAmount: 1 }).toArray();
        const displayMap = {};
        const donatedMap = {};
        for (const u of users) {
            displayMap[u.username] = u.displayName || u.username.split('@')[0];
            donatedMap[u.username] = Number(u.donationAmount) || 0;
        }

        const sorted = Object.entries(userTotals)
            .map(([username, score]) => ({
                username,
                displayName: displayMap[username] || username.split('@')[0],
                donationAmount: donatedMap[username] || 0,
                score,
                record: userRecord[username] || { wins: 0, losses: 0, pushes: 0 },
                gotwWins: userGotwWins[username] || 0,
                zeroWeeks: userZeroWeeks[username] || 0,
                perfectWeeks: userPerfectWeeks[username] || 0,
                winningWeeks: userWinningWeeks[username] || 0,
            }))
            .sort((a, b) => {
                if (b.score !== a.score) return b.score - a.score;
                if (parseInt(season) >= 2026 && b.gotwWins !== a.gotwWins) return b.gotwWins - a.gotwWins;
                if (a.zeroWeeks !== b.zeroWeeks) return a.zeroWeeks - b.zeroWeeks;
                if (b.perfectWeeks !== a.perfectWeeks) return b.perfectWeeks - a.perfectWeeks;
                return b.winningWeeks - a.winningWeeks;
            });

        res.json(sorted);
    } catch (error) {
        console.error('Error fetching leaderboard:', error);
        res.status(500).json({ error: 'Error fetching leaderboard' });
    }
});

// Users currently running a perfect (3-0 or better) record on this week's scored picks
app.get('/api/perfect-week-watch', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const picks = await db.collection('Picks').find({ result: { $exists: true } }).toArray();

        const userRecord = {};
        for (const pick of picks) {
            if (!userRecord[pick.username]) userRecord[pick.username] = { wins: 0, losses: 0, pushes: 0 };
            if (pick.result === 1) userRecord[pick.username].wins++;
            else if (pick.result === -1) userRecord[pick.username].losses++;
            else if (pick.result === 0) userRecord[pick.username].pushes++;
        }

        const perfectUsernames = Object.entries(userRecord)
            .filter(([, record]) => record.losses === 0 && record.pushes === 0 && record.wins >= 3)
            .map(([username, record]) => ({ username, record }));

        if (perfectUsernames.length === 0) return res.json([]);

        const users = await db.collection('User_Details')
            .find({ username: { $in: perfectUsernames.map(p => p.username) } })
            .project({ username: 1, displayName: 1, donationAmount: 1 })
            .toArray();
        const userMap = {};
        for (const u of users) userMap[u.username] = u;

        const result = perfectUsernames
            .map(({ username, record }) => ({
                username,
                displayName: userMap[username]?.displayName || username.split('@')[0],
                donationAmount: Number(userMap[username]?.donationAmount) || 0,
                record,
            }))
            .sort((a, b) => b.record.wins - a.record.wins);

        res.json(result);
    } catch (error) {
        console.error('Error fetching perfect week watch:', error);
        res.status(500).json({ error: 'Error fetching perfect week watch' });
    }
});

// Users currently running a winless (0-3 or worse) record on this week's scored picks
app.get('/api/winless-week-watch', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const picks = await db.collection('Picks').find({ result: { $exists: true } }).toArray();

        const userRecord = {};
        for (const pick of picks) {
            if (!userRecord[pick.username]) userRecord[pick.username] = { wins: 0, losses: 0, pushes: 0 };
            if (pick.result === 1) userRecord[pick.username].wins++;
            else if (pick.result === -1) userRecord[pick.username].losses++;
            else if (pick.result === 0) userRecord[pick.username].pushes++;
        }

        const winlessUsernames = Object.entries(userRecord)
            .filter(([, record]) => record.wins === 0 && record.pushes === 0 && record.losses >= 3)
            .map(([username, record]) => ({ username, record }));

        if (winlessUsernames.length === 0) return res.json([]);

        const users = await db.collection('User_Details')
            .find({ username: { $in: winlessUsernames.map(p => p.username) } })
            .project({ username: 1, displayName: 1, donationAmount: 1 })
            .toArray();
        const userMap = {};
        for (const u of users) userMap[u.username] = u;

        const result = winlessUsernames
            .map(({ username, record }) => ({
                username,
                displayName: userMap[username]?.displayName || username.split('@')[0],
                donationAmount: Number(userMap[username]?.donationAmount) || 0,
                record,
            }))
            .sort((a, b) => b.record.losses - a.record.losses);

        res.json(result);
    } catch (error) {
        console.error('Error fetching winless week watch:', error);
        res.status(500).json({ error: 'Error fetching winless week watch' });
    }
});

app.get('/api/get-pick-history', async (req, res) => {
    try {
        const { season, username } = req.query;
        const db = client.db(DATABASE_NAME);

        const filter = {};
        if (season) filter.season = { $in: [season, parseInt(season)] };
        if (username) filter.username = username;

        const data = await db.collection('Picks_History').find(filter).toArray();
        return res.json(data);
    } catch (error) {
        console.log(error);
        res.status(500).json({ error: 'Error fetching data from MongoDB' });
    }
});

// Closing line value for one pick, in points: positive means the pick's line was better
// than where the game closed. Returns null when the pick has no comparable closing line
// (non-spread/total pick types, unparseable value, or the game has no stored line).
function computePickClv(pick, game) {
    const pickValue = parseFloat(pick.value);
    if (isNaN(pickValue)) return null;

    let closingLine = null;
    let clv = null;

    if (pick.type === 'favorite' || pick.type === 'dog') {
        // Determine which side was picked from the text (team name is everything before the last token)
        const pickedTeam = (pick.text || '').trim().split(' ').slice(0, -1).join(' ');
        const isHome = pickedTeam === pick.homeTeam;
        closingLine = isHome ? game.home_spread : game.away_spread;
        if (closingLine == null) return null;
        clv = pickValue - closingLine;
    } else if (pick.type === 'over') {
        closingLine = game.over;
        if (closingLine == null) return null;
        clv = closingLine - pickValue;
    } else if (pick.type === 'under') {
        closingLine = game.under ?? game.over;
        if (closingLine == null) return null;
        clv = pickValue - closingLine;
    } else {
        return null;
    }

    // Lines entered via Manage Games are stored as typed (e.g. "+5.5"); normalize to a number.
    closingLine = parseFloat(closingLine);
    if (isNaN(closingLine) || isNaN(clv)) return null;

    return { pickValue, closingLine, clv: parseFloat(clv.toFixed(1)) };
}

// Season CLV per user: total points of CLV across every graded pick that has a closing
// line, plus the per-pick average and how many picks were counted.
app.get('/api/clv-summary', async (req, res) => {
    try {
        const { season } = req.query;
        const db = client.db(DATABASE_NAME);

        const pickFilter = { result: { $exists: true } };
        if (season) pickFilter.season = { $in: [season, parseInt(season)] };

        const picks = await db.collection('Picks_History').find(pickFilter).toArray();
        const gameIds = [...new Set(picks.map(p => p.gameId))];
        const games = await db.collection('Games_History')
            .find({ gameId: { $in: [...gameIds, ...gameIds.map(String), ...gameIds.map(Number).filter(n => !isNaN(n))] } })
            .toArray();

        const gameMap = {};
        for (const g of games) gameMap[String(g.gameId)] = g;

        const summary = {};
        for (const pick of picks) {
            const game = gameMap[String(pick.gameId)];
            if (!game) continue;
            const result = computePickClv(pick, game);
            if (!result) continue;
            const entry = summary[pick.username] || (summary[pick.username] = { total: 0, count: 0 });
            entry.total += result.clv;
            entry.count += 1;
        }

        for (const entry of Object.values(summary)) {
            entry.total = parseFloat(entry.total.toFixed(1));
            entry.average = entry.count ? parseFloat((entry.total / entry.count).toFixed(2)) : 0;
        }

        res.json(summary);
    } catch (error) {
        console.error('Error fetching CLV summary:', error);
        res.status(500).json({ error: 'Error fetching CLV summary' });
    }
});

app.get('/api/sharp-report', async (req, res) => {
    try {
        const { season } = req.query;
        const db = client.db(DATABASE_NAME);

        const pickFilter = { result: { $exists: true } };
        if (season) pickFilter.season = { $in: [season, parseInt(season)] };

        const [picks, games, users] = await Promise.all([
            db.collection('Picks_History').find(pickFilter).toArray(),
            db.collection('Games_History').find({}).toArray(),
            db.collection('User_Details').find({}).toArray(),
        ]);

        const gameMap = {};
        for (const g of games) gameMap[String(g.gameId)] = g;

        const userMap = {};
        for (const u of users) userMap[u.username] = u.displayName || u.username.split('@')[0];

        const sharpPicks = [];

        for (const pick of picks) {
            const game = gameMap[String(pick.gameId)];
            if (!game) continue;

            const result = computePickClv(pick, game);
            if (!result) continue;
            const { pickValue, closingLine, clv } = result;

            if (clv < 3) continue;

            sharpPicks.push({
                week: pick.week,
                season: pick.season,
                displayName: userMap[pick.username] ?? pick.username.split('@')[0],
                text: pick.text,
                pickValue,
                closingLine,
                clv,
                type: pick.type,
            });
        }

        sharpPicks.sort((a, b) => b.clv - a.clv);
        res.json(sharpPicks);
    } catch (error) {
        console.error('Error fetching sharp report:', error);
        res.status(500).json({ error: 'Error fetching sharp report' });
    }
});

// Grades a spread/total pick at an arbitrary line against the final score:
// 1 = win, -1 = loss, 0 = push, null = not gradable (unknown side or pick type).
function gradePickAtLine(pick, rawLine, homeScore, awayScore) {
    const line = parseFloat(rawLine); // guard: string lines like "+5.5" would concatenate below
    if (isNaN(line)) return null;
    let margin;
    if (pick.type === 'favorite' || pick.type === 'dog') {
        const pickedTeam = (pick.text || '').trim().split(' ').slice(0, -1).join(' ');
        if (pickedTeam === pick.homeTeam) margin = homeScore - awayScore + line;
        else if (pickedTeam === pick.awayTeam) margin = awayScore - homeScore + line;
        else return null;
    } else if (pick.type === 'over') {
        margin = homeScore + awayScore - line;
    } else if (pick.type === 'under') {
        margin = line - (homeScore + awayScore);
    } else {
        return null;
    }
    return margin > 0 ? 1 : margin < 0 ? -1 : 0;
}

// "Lazy Tax": each user's record as graded, vs. their record if every pick whose line
// closed MORE favorable for them (negative CLV) had been taken at the closing line instead.
// Other picks (including GOTW, which has no CLV) keep their actual result, so the actual
// record matches the leaderboard. Returns one row per (season, user).
app.get('/api/lazy-tax-report', async (req, res) => {
    try {
        const { season } = req.query;
        const cacheKey = season || 'All';
        if (lazyTaxReportCache.has(cacheKey)) {
            return res.json(lazyTaxReportCache.get(cacheKey));
        }

        const db = client.db(DATABASE_NAME);
        const pickFilter = { result: { $in: [1, -1, 0] } };
        if (season) pickFilter.season = { $in: [season, parseInt(season)] };

        const [picks, users] = await Promise.all([
            db.collection('Picks_History').find(pickFilter).toArray(),
            db.collection('User_Details').find({}).project({ username: 1, displayName: 1, donationAmount: 1 }).toArray(),
        ]);

        const gameIds = [...new Set(picks.map(p => p.gameId).filter(id => id != null))];
        const games = await db.collection('Games_History')
            .find({ gameId: { $in: [...gameIds, ...gameIds.map(String), ...gameIds.map(Number).filter(n => !isNaN(n))] } })
            .toArray();
        const gameMap = {};
        for (const g of games) gameMap[String(g.gameId)] = g;

        // Picks the closing line would have helped: negative CLV.
        const candidates = [];
        for (const pick of picks) {
            const game = gameMap[String(pick.gameId)];
            if (!game) continue;
            const clv = computePickClv(pick, game);
            if (clv && clv.clv < 0) candidates.push({ pick, ...clv });
        }

        // Final scores aren't persisted; fetch them per (season, week) for candidate picks only.
        // Assumes regular season (weekType 2), same as the worst beats report.
        const weekKeys = [...new Set(candidates.map(c => `${c.pick.season}|${c.pick.week}`))];
        const scoresByWeek = {};
        await Promise.all(weekKeys.map(async (key) => {
            const [seasonKey, weekKey] = key.split('|');
            const results = await getCachedWeeklyResults(seasonKey, 2, weekKey);
            const map = {};
            for (const r of results) if (r.completed) map[String(r.gameId)] = r;
            scoresByWeek[key] = map;
        }));

        const userMap = {};
        for (const u of users) userMap[u.username] = u;

        const rows = {};
        const rowFor = (pick) => {
            const key = `${pick.season}|${pick.username}`;
            if (!rows[key]) {
                const u = userMap[pick.username];
                rows[key] = {
                    season: pick.season,
                    username: pick.username,
                    displayName: u?.displayName || pick.username.split('@')[0],
                    donationAmount: Number(u?.donationAmount) || 0,
                    actual: { wins: 0, losses: 0, pushes: 0 },
                    notLazy: { wins: 0, losses: 0, pushes: 0 },
                    betterLines: 0,
                    pointsLeft: 0,
                    flips: [],
                };
            }
            return rows[key];
        };
        const tally = (record, result) => {
            if (result === 1) record.wins++;
            else if (result === -1) record.losses++;
            else record.pushes++;
        };

        // Re-grade candidates at the closing line. Skip any pick whose re-grade at its own line
        // doesn't reproduce the stored result (bad score/line data), leaving it unchanged.
        const regraded = new Map();
        for (const c of candidates) {
            const game = scoresByWeek[`${c.pick.season}|${c.pick.week}`]?.[String(c.pick.gameId)];
            if (!game) continue;
            const home = parseFloat(game.homeScore);
            const away = parseFloat(game.awayScore);
            if (Number.isNaN(home) || Number.isNaN(away)) continue;
            if (gradePickAtLine(c.pick, c.pickValue, home, away) !== c.pick.result) continue;
            const closingResult = gradePickAtLine(c.pick, c.closingLine, home, away);
            if (closingResult == null) continue;
            regraded.set(c.pick, { ...c, closingResult });
        }

        for (const pick of picks) {
            const row = rowFor(pick);
            tally(row.actual, pick.result);
            const r = regraded.get(pick);
            if (!r) {
                tally(row.notLazy, pick.result);
                continue;
            }
            row.betterLines++;
            tally(row.notLazy, r.closingResult);
            if (r.closingResult !== pick.result) {
                row.pointsLeft += r.closingResult - pick.result;
                row.flips.push({
                    week: pick.week,
                    text: pick.text,
                    type: pick.type,
                    pickValue: r.pickValue,
                    closingLine: r.closingLine,
                    clv: r.clv,
                    actualResult: pick.result,
                    closingResult: r.closingResult,
                });
            }
        }

        const out = Object.values(rows);
        for (const row of out) row.flips.sort((a, b) => a.week - b.week);
        out.sort((a, b) => b.pointsLeft - a.pointsLeft || b.betterLines - a.betterLines);
        lazyTaxReportCache.set(cacheKey, out);
        res.json(out);
    } catch (error) {
        console.error('Error fetching lazy tax report:', error);
        res.status(500).json({ error: 'Error fetching lazy tax report' });
    }
});

// Groups graded picks by (season, week, game, side) — e.g. "Chiefs -3.5" or "Over 44.5" —
// and reports how many points the bet missed/covered by (using the real final score) plus
// how many bettors won vs. lost that exact bet. Used to surface "worst beats": bets that
// came down to a hair (small pointsOff) that also burned a lot of people (very negative netBettors).
app.get('/api/worst-beats-report', async (req, res) => {
    try {
        const { season } = req.query;
        const cacheKey = season || 'All';
        if (worstBeatsReportCache.has(cacheKey)) {
            return res.json(worstBeatsReportCache.get(cacheKey));
        }

        const db = client.db(DATABASE_NAME);

        const pickFilter = { result: { $exists: true }, gameId: { $ne: null } };
        if (season) pickFilter.season = { $in: [season, parseInt(season)] };

        const [picks, users] = await Promise.all([
            db.collection('Picks_History').find(pickFilter).toArray(),
            db.collection('User_Details').find({}).project({ username: 1, displayName: 1 }).toArray(),
        ]);

        const userMap = {};
        for (const u of users) userMap[u.username] = u.displayName || u.username.split('@')[0];

        // Final scores are never persisted once picks are graded, so re-fetch them from ESPN
        // per distinct (season, week). Assumes regular season (weekType 2) for all logged picks.
        const weekKeys = [...new Set(picks.map(p => `${p.season}|${p.week}`))];
        const scoresByWeek = {};
        await Promise.all(weekKeys.map(async (key) => {
            const [seasonKey, weekKey] = key.split('|');
            const results = await getCachedWeeklyResults(seasonKey, 2, weekKey);
            const map = {};
            for (const r of results) {
                if (!r.completed) continue;
                map[String(r.gameId)] = r;
            }
            scoresByWeek[key] = map;
        }));

        const groups = {};

        for (const pick of picks) {
            const weekKey = `${pick.season}|${pick.week}`;
            const game = scoresByWeek[weekKey]?.[String(pick.gameId)];
            if (!game) continue;


            const homeScore = parseFloat(game.homeScore);
            const awayScore = parseFloat(game.awayScore);
            const value = parseFloat(pick.value);
            if ([homeScore, awayScore, value].some(Number.isNaN)) continue;

            const pickedTeam = (pick.text || '').trim().split(' ').slice(0, -1).join(' ');
            let side, betCategory, margin;

            if (pick.type === 'favorite' || pick.type === 'dog' || pick.type === 'gotw') {
                const isTotal = pick.type === 'gotw' && (pick.text.includes('Over') || pick.text.includes('Under'));
                if (isTotal) {
                    const isOver = pick.text.includes('Over');
                    side = isOver ? 'over' : 'under';
                    betCategory = 'total';
                    margin = isOver ? (homeScore + awayScore - value) : (value - (homeScore + awayScore));
                } else {
                    if (pickedTeam !== pick.homeTeam && pickedTeam !== pick.awayTeam) continue;
                    side = pickedTeam;
                    betCategory = 'spread';
                    margin = side === pick.homeTeam
                        ? homeScore + value - awayScore
                        : awayScore + value - homeScore;
                }
            } else if (pick.type === 'over') {
                side = 'over';
                betCategory = 'total';
                margin = homeScore + awayScore - value;
            } else if (pick.type === 'under') {
                side = 'under';
                betCategory = 'total';
                margin = value - (homeScore + awayScore);
            } else {
                continue;
            }

            const key = `${pick.season}|${pick.week}|${pick.gameId}|${betCategory}|${side}`;
            if (!groups[key]) {
                groups[key] = {
                    season: pick.season,
                    week: pick.week,
                    gameId: pick.gameId,
                    betCategory,
                    side,
                    homeTeam: pick.homeTeam,
                    awayTeam: pick.awayTeam,
                    margins: [],
                    wins: 0,
                    losses: 0,
                    pushes: 0,
                    bettors: [],
                };
            }

            const g = groups[key];
            g.margins.push(margin);
            const result = Number(pick.result);
            if (result === 1) g.wins += 1;
            else if (result === -1) g.losses += 1;
            else g.pushes += 1;
            g.bettors.push({ displayName: userMap[pick.username] ?? pick.username.split('@')[0], result });
        }

        const rows = Object.values(groups).map((g) => {
            const avgMargin = g.margins.reduce((a, b) => a + b, 0) / g.margins.length;
            const label = g.betCategory === 'total'
                ? `${g.side === 'over' ? 'Over' : 'Under'} — ${g.awayTeam} @ ${g.homeTeam}`
                : g.side;

            return {
                season: g.season,
                week: g.week,
                gameId: g.gameId,
                betCategory: g.betCategory,
                label,
                homeTeam: g.homeTeam,
                awayTeam: g.awayTeam,
                pointsOff: parseFloat(Math.abs(avgMargin).toFixed(2)),
                margin: parseFloat(avgMargin.toFixed(2)),
                wins: g.wins,
                losses: g.losses,
                pushes: g.pushes,
                netBettors: g.wins - g.losses,
                totalBettors: g.wins + g.losses + g.pushes,
                bettors: g.bettors,
            };
        });

        rows.sort((a, b) => a.pointsOff - b.pointsOff);
        worstBeatsReportCache.set(cacheKey, rows);
        res.json(rows);
    } catch (error) {
        console.error('Error fetching worst beats report:', error);
        res.status(500).json({ error: 'Error fetching worst beats report' });
    }
});

app.get('/api/seasons', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const seasons = await db.collection('Picks_History').distinct('season');
        const sorted = seasons.filter(Boolean).map(String).sort((a, b) => parseInt(b) - parseInt(a));
        res.json(sorted);
    } catch (error) {
        res.status(500).json({ error: 'Error fetching seasons' });
    }
});


// Donor badge tiers — admin-configurable list of {minAmount, icon, color, label}.
// A user's badge is the highest tier whose minAmount they meet/exceed (see donationAmount
// on User_Details, set via /api/update-userdetails). No row => no badge for that amount.
app.get('/api/donor-tiers', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const tiers = await db.collection('Donor_Tiers').find({}).sort({ minAmount: -1 }).toArray();
        res.json(tiers);
    } catch (error) {
        console.error('Error fetching donor tiers:', error);
        res.status(500).json({ error: 'Error fetching donor tiers' });
    }
});

app.post('/api/donor-tiers', adminLimiter, async (req, res) => {
    try {
        const { minAmount, icon, color, label } = req.body;
        if (minAmount === undefined || !icon || !label) {
            return res.status(400).json({ error: 'minAmount, icon, and label are required' });
        }
        const db = client.db(DATABASE_NAME);
        const doc = { minAmount: Number(minAmount), icon, color: color || '#D4AF37', label };
        const result = await db.collection('Donor_Tiers').insertOne(doc);
        res.json({ ...doc, _id: result.insertedId });
    } catch (error) {
        console.error('Error creating donor tier:', error);
        res.status(500).json({ error: 'Error creating donor tier' });
    }
});

app.put('/api/donor-tiers/:id', adminLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const { minAmount, icon, color, label } = req.body;
        const db = client.db(DATABASE_NAME);
        await db.collection('Donor_Tiers').updateOne(
            { _id: new ObjectId(id) },
            { $set: { minAmount: Number(minAmount), icon, color: color || '#D4AF37', label } }
        );
        res.json({ success: true });
    } catch (error) {
        console.error('Error updating donor tier:', error);
        res.status(500).json({ error: 'Error updating donor tier' });
    }
});

app.delete('/api/donor-tiers/:id', adminLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const db = client.db(DATABASE_NAME);
        await db.collection('Donor_Tiers').deleteOne({ _id: new ObjectId(id) });
        res.json({ success: true });
    } catch (error) {
        console.error('Error deleting donor tier:', error);
        res.status(500).json({ error: 'Error deleting donor tier' });
    }
});

// Donation-based access thresholds for beta/admin-only features (odds-shift
// text alerts, public betting consensus). A null threshold means the feature
// stays admin-only; a number means any donor whose donationAmount meets or
// exceeds it also gets access. Single shared settings document.
app.get('/api/feature-access-settings', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const settings = await db.collection('Feature_Access_Settings').findOne({ key: 'default' });
        res.json({
            oddsAlertThreshold: settings?.oddsAlertThreshold ?? null,
            publicBettingThreshold: settings?.publicBettingThreshold ?? null,
        });
    } catch (error) {
        console.error('Error fetching feature access settings:', error);
        res.status(500).json({ error: 'Error fetching feature access settings' });
    }
});

app.put('/api/feature-access-settings', adminLimiter, async (req, res) => {
    try {
        const { oddsAlertThreshold, publicBettingThreshold } = req.body;
        const db = client.db(DATABASE_NAME);
        await db.collection('Feature_Access_Settings').updateOne(
            { key: 'default' },
            {
                $set: {
                    key: 'default',
                    oddsAlertThreshold: oddsAlertThreshold === null || oddsAlertThreshold === undefined || oddsAlertThreshold === '' ? null : Number(oddsAlertThreshold),
                    publicBettingThreshold: publicBettingThreshold === null || publicBettingThreshold === undefined || publicBettingThreshold === '' ? null : Number(publicBettingThreshold),
                }
            },
            { upsert: true }
        );
        res.json({ success: true });
    } catch (error) {
        console.error('Error updating feature access settings:', error);
        res.status(500).json({ error: 'Error updating feature access settings' });
    }
});

app.get('/api/userdetails', async (req, res) => {
    try {
        const { username } = req.query;
        const db = client.db(DATABASE_NAME);
        const data = await db.collection('User_Details').find({ username: username }).toArray();
        res.json(data);
    } catch (error) {
        console.log(error)
        res.status(500).json({ error: 'Error fetching data from MongoDB' });
    }
});

app.delete('/api/users/:username', adminLimiter, async (req, res) => {
    try {
        const { username } = req.params;
        const db = client.db(DATABASE_NAME);
        await db.collection('User_Details').deleteOne({ username });
        res.json({ success: true });
    } catch (error) {
        console.error('Error deleting user:', error);
        res.status(500).json({ error: 'Error deleting user' });
    }
});

app.get('/api/get-users', async (req, res) => {
    try {
        const db = client.db(DATABASE_NAME);
        const data = await db.collection('User_Details').find({}).toArray();
        res.json(data);
    } catch (error) {
        console.log(error)
        res.status(500).json({ error: 'Error fetching data from MongoDB' });
    }
});

app.post('/api/has-paid', async (req, res) => {
    try {
        const { username } = req.body;
        const db = client.db(DATABASE_NAME);
        const userDetails = db.collection('User_Details');
        const filter = { username: username };

        const update = {
            $set: {
                hasPaid: true
            }
        };

        const options = { upsert: true };
        await userDetails.updateOne(filter, update, options);
        console.log(`Updated hasPaid for username: ${username}`);
        res.json({ success: true });
    } catch (error) {
        console.error('Error updating user details:', error);
    }
});

app.post('/api/update-userdetails', async (req, res) => {
    try {
        const { username, receiveSundayReminder, displayName, phoneNumber, hasPaid, donationAmount, oddsAlertEnabled, oddsAlertThreshold } = req.body;
        const db = client.db(DATABASE_NAME);
        const userDetails = db.collection('User_Details');
        const filter = { username: username };

        const update = {
            $set: {
                username: username,
                receiveSundayReminder: receiveSundayReminder,
                displayName: displayName,
                phoneNumber: phoneNumber,
                hasPaid: !!hasPaid,
            }
        };
        // Only touch these fields when the caller explicitly sends them —
        // several callers (e.g. the user's own account-settings save) don't
        // include donationAmount/oddsAlert* at all, and defaulting them to
        // 0/false here would silently wipe out values an admin set elsewhere.
        if (donationAmount !== undefined) update.$set.donationAmount = Number(donationAmount) || 0;
        if (oddsAlertEnabled !== undefined) update.$set.oddsAlertEnabled = !!oddsAlertEnabled;
        if (oddsAlertThreshold !== undefined) update.$set.oddsAlertThreshold = Number(oddsAlertThreshold);

        const options = { upsert: true };
        await userDetails.updateOne(filter, update, options);
        console.log(`Updated Details for username: ${username}, receiveSundayReminder: ${receiveSundayReminder}, displayName: ${displayName}`);
        res.json({ success: true });
    } catch (error) {
        console.error('Error updating user details:', error);
    }
});

app.post('/api/set-cookie', (req, res) => {
    const { token } = req.body;

    if (!token) {
        return res.status(400).json({ error: 'Token is required' });
    }

    res.cookie('authToken', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'Strict',
        maxAge: 24 * 60 * 60 * 1000
    });

    res.json({ success: true });
});

app.post('/api/logout', (req, res) => {
    res.clearCookie('authToken', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'Strict'
    });
    res.json({ success: true });
});

app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'client/build', 'index.html'));
});

const port = process.env.PORT || 5000;

app.listen(port, () => {
    console.log(`Server is running on port ${port}`);
});

process.on('SIGINT', async () => {
    await client.close();
    console.log('MongoDB connection closed');
    process.exit(0);
});
