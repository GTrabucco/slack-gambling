# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

A private group of friends running a season-long NFL pick'em pool. They mostly use it on their phones on game days: they get picks in before kickoff, then follow results, standings and each other's picks while the games are on. An admin (the pool organizer) also runs the pool through the in-app admin tools.

## Product Purpose

Slack Gambling runs the pool from start to finish. Each week every player makes five picks: a favorite, an underdog, an over, an under, and the Game of the Week (GOTW). Before the 2026 season it was four picks a week. The app grades the picks against the spread or total, keeps season standings, and surfaces the stories of the week. Success means three things:

- **Bragging rights.** The app feeds the group's banter: standings, perfect and 0/5 week watches, GOTW reveals, worst beats, and "who's got action" on live games.
- **Sharp analysis.** Players who want to get better can see whether they actually beat the market: closing line value (CLV), Beat the Close, Lazy Tax, pick timing, splits by spread range, totals bands, and prime time vs day games.
- **Frictionless picks.** Getting five picks in before kickoff should be fast. Reminders, line-change notes and per-game locks should just work.

## Positioning

It's built for one specific friend group, not for a mass-market sportsbook or a generic pick'em site. Its in-jokes, its persona ("Steven"), and how deep its line-value analytics go for a casual pool are things a neutral product couldn't copy.

## Operating Context

- Picks lock per game at kickoff. A pick in a game that has started can't be changed.
- Sunday SMS reminders (Twilio) link players back to the site. Odds-alert texts go out when a locked line moves favorably.
- Lines, scores, injuries, weather and public betting splits come from external odds and ESPN data jobs.
- Players pay the buy-in by Venmo or Cash App outside the app. The app only records whether a player has paid.
- Mobile-first use: there's a bottom tab bar on phones, and the dashboard is the home screen.

## Capabilities and Constraints

- Player surfaces: Dashboard (summary cards, top leaderboard, perfect/winless week watches, GOTW reveal), Week Picks, Pick History, Standings (with Total and Avg CLV), Advanced Stats reports, Account, Report Issue.
- Admin surfaces: scoring, games, picks, accounts, donor perks, team IDs and records, cron jobs, logs, reports, broadcast texts, Sunday reminder config.
- Donor tiers unlock perks and badges. Feature access can be gated per tier.
- Terminology: favorite, dog, over, under, GOTW, push, CLV, closing line, "Steven" (the name used for the app's own components and persona).
- Stack (existing): a React 18 + MUI 6 client on Vite, an Express + MongoDB server, Auth0 for login, hosting on Heroku.

## Brand Commitments

- The name "Slack Gambling" is fixed.
- The Steven persona and logo are fixed (`client/public/stevenlogo.png`, `stevenlogo-outline.png`).
- Voice: an irreverent in-joke. It's trash-talky group humor among friends, never corporate or sportsbook-promotional.

## Evidence on Hand

- Real pick history, standings and CLV data live in the production database. Read it only, and never fabricate stats.
- Assets: the Steven logo, gold/silver/bronze medal SVGs, `dumpsterfire.png`, team logos (`client/public/logos`), Venmo and Cash App marks.
- There are no testimonials, press or marketing claims, and none should be invented.

## Product Principles

1. Picks come first. Making, checking and locking picks must never be slower than it is now.
2. Make the group's stories visible. Whatever drives banter (streaks, beats, reveals, who's on what) belongs up front.
3. Be honest about edge. Analytics show real line value, never flattery or invented numbers.
4. Build for the phone on Sunday. Assume one hand, live games and a quick glance.
5. It's the group's joke. Humor lives in the copy and persona, never at the expense of clarity about the money or the picks.
