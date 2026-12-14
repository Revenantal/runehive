# 0016. Debug-only item grants through a separate elevated account

- **Status:** accepted; per-request logout amended by [0036](0036-idle-debug-grant-session.md)
- **Date:** 2026-12-01

## Context

The owner wants to add items to the test character (an axe it no longer has) and remove items (replicated cubes) for debugging, from the Character Monitor and from sample scripts, but never for live agents. The ground rules forbid item grants and direct game-state edits, and the headless login refuses elevated accounts. The owner approved this narrow exception on 2026-12-01. See the [monitor revision plan](../plans/headless-monitor-revision.md), item 10.

What the pinned engine does (read from `lostcity/engine`, nothing changed):

- Cheat commands arrive as an ordinary client packet and are gated by the sender's `staffmodlevel`. `::giveother <username> <item> (amount)` needs level 3 and exists only in production mode. `::give` (to oneself) also needs level 3.
- Item names are the server's internal names, so the monitor's tool would take those, not display names.
- There is **no destroy command in production mode**. `::clearinv` is a developer-only procedure that exists only when the server is *not* in production mode, where every login would also be forced to level 4. Our login would then be refused as elevated.
- The `test` account is level 0 and the headless login was accepted as an ordinary player, which suggests the shared server is in production mode. This is an inference; the setting itself is on the devserver and was not read.

## Decision

- **Give, via a second account.** A separate dev account with staffmodlevel 3 logs in through the host (a clearly named dev path that accepts the elevated reply and is never used for agent sessions), sends one `::giveother test <item> <count>` for each request, and logs out. The bot character `test` stays an ordinary player and is never elevated.
- **Dev flag.** The capability exists only when the host starts the bot with an explicit dev flag. Without it the script's `player` has no give, so live agents cannot reach it. Credentials for the dev account are host-owned configuration, never in scripts, logs or fixtures.
- **Evidence.** Each grant is a monitor event with source `script` or `viewer` and a `dev-grant` name, and a run containing a grant is marked as not clean evidence of agent behavior.
- **Remove.** Dropped from scope. Production mode has no destroy command, and the original reason (the replicated cubes of a random event) is better solved by a script that completes the event, tracked in the plan. Ordinary dropping stays available through the game's own interface.

## Consequences

Done on approval: the ground rule in AGENTS.md carries this exception. A dev account `runehive` was registered through the ordinary login (so the server stored its normal password hash) and then its `staffmodlevel` was set to 3 with one targeted update of that single row in the server's SQLite `account` table. No other row, no server source and no configuration changed. The account name and a generated password are in the Git-ignored `.env` as `RUNEHIVE_DEV_ACCOUNT` and `RUNEHIVE_DEV_PASSWORD`; the password is not printed or logged. The give capability itself is not built yet. The dev account is a visible second player while it is logged in, and its staff level means it must never be used for agent sessions.
