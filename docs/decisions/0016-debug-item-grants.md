# 0016. Debug-only item grants through a separate elevated account

- **Status:** proposed
- **Date:** 2026-12-01

## Context

The owner wants to add items to the test character (an axe it no longer has) and remove items (replicated cubes) for debugging, from the Character Monitor and from sample scripts, but never for live agents. The ground rules forbid item grants and direct game-state edits, and the headless login refuses elevated accounts. This record proposes a narrow exception and needs the owner's approval of the rule change and of the server-side step below. See the [monitor revision plan](../plans/headless-monitor-revision.md), item 10.

What the pinned engine does (read from `lostcity/engine`, nothing changed):

- Cheat commands arrive as an ordinary client packet and are gated by the sender's `staffmodlevel`. `::giveother <username> <item> (amount)` needs level 3 and exists only in production mode. `::give` (to oneself) also needs level 3.
- Item names are the server's internal names, so the monitor's tool would take those, not display names.
- There is **no destroy command in production mode**. `::clearinv` is a developer-only procedure that exists only when the server is *not* in production mode, where every login would also be forced to level 4. Our login would then be refused as elevated.
- The `test` account is level 0 and the headless login was accepted as an ordinary player, which suggests the shared server is in production mode. This is an inference; the setting itself is on the devserver and was not read.

## Proposed decision

- **Give, via a second account.** A separate dev account with staffmodlevel 3 logs in through the host (a clearly named dev path that accepts the elevated reply and is never used for agent sessions), sends one `::giveother test <item> <count>` for each request, and logs out. The bot character `test` stays an ordinary player and is never elevated.
- **Dev flag.** The capability exists only when the host starts the bot with an explicit dev flag. Without it the script's `player` has no give, so live agents cannot reach it. Credentials for the dev account are host-owned configuration, never in scripts, logs or fixtures.
- **Evidence.** Each grant is a monitor event with source `script` or `viewer` and a `dev-grant` name, and a run containing a grant is marked as not clean evidence of agent behavior.
- **Remove.** Not decided. Production mode has no destroy command. Options: use ordinary play (drop, then the ground item despawns on its own timer), enable a content-level debug command on the devserver, or leave removal to a fresh account.

## Consequences

Needs, before any build: the owner's approval to amend the ground rule in AGENTS.md for this dev-flagged case; an account whose `staffmodlevel` is raised to 3 in the server database (a server-state edit the owner must make or approve); and a choice on removal. The dev account is a visible second player in the world while it is logged in.
