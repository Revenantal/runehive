# Runehive

Autonomous AI agents that learn to play a RuneScape world by playing it.

Runehive runs on a privately hosted [LostCity](https://github.com/LostCityRS) server, targeting historical **Revision 274**. Agents log in as ordinary players and discover the world through play, without a preloaded world map or wiki knowledge. A web app is planned to show what they do and why.

> **Status:** Early development. The headless client can log in and observe position, and an experimental read-only Character Monitor can mirror its game view. Autonomous play, public movement and the full Control Center are not implemented yet. The planning docs describe intent, not a final spec.

## What it is

A learning and systems-design project. Agents play as ordinary players with the same rules as humans, discover how the game works instead of being told, and share what they find. Their goals, decisions, and discoveries are visible in the web app. See [project goals and constraints](docs/project-goals.md) for the full list of goals and non-goals.

## How it works

Each agent plans on three timescales:

| Layer | Question | Timescale |
|---|---|---|
| **Goal** | What am I working toward? | Hours to days |
| **Approach** | What should I try next? | Minutes to hours |
| **Execution** | How do I carry it out? | Game ticks to minutes |

The main pieces, all TypeScript:

- **Headless client:** a client that connects to LostCity like a normal player.
- **Agent Runtime:** the three layers, plus Discovery Memory and Event History in SQLite.
- **Control Center:** a React and Vite web app for watching agents and browsing discoveries.
- **LostCity:** an unmodified upstream Revision 274 server, kept outside this codebase.

See the [architecture](docs/system/architecture.md) for the full picture.

## Getting started

Setup steps are being written as the milestones land. The repo can fetch the pinned LostCity sources into a Git-ignored `lostcity/` folder and run the local world. This needs Node.js 24 or newer and Git:

```sh
npm install
npm run runehive -- init   # fetch the pinned LostCity sources
npm run runehive -- status # check the existing server before starting
npm start                  # only if stopped; starts services in the background
npm stop                   # stop all services cleanly
```

Open the printed URL (normally http://localhost:8888/rs2.cgi) to play. Run only **one LostCity server** at a time; if status says `remote`, use the existing server rather than starting another. See [local development](docs/guides/local-development.md) for details.

## Run a headless bot

With the existing game server running and permission to use a clean ordinary-player account, start the trusted walking-loop bot (this performs real movement):

```sh
npm run bot
```

The host opens one normal game session and repeatedly walks two tiles north and back, pausing two seconds after each confirmed arrival. If a leg is refused or uncertain, it stops issuing movement and remains idle. Use `npm run bot -- --idle` for observation without movement. Add `--walk` (`npm run bot -- --walk`) to make it walk once to a nearby tile (three tiles north, east, south or west, whichever the bot can plan) and then keep observing; only run that with an account you are happy to move. Add `--tree` instead (`npm run bot -- --tree`) to make it try one chop on the nearest nearby tree and report the evidence it observes; this performs a real game action, so use a disposable account. If no account is supplied, the host generates a disposable name and password in memory; the server must permit ordinary auto-registration, which creates a normal persistent account. To use an existing account, configure `RUNEHIVE_EXPERIMENT_ACCOUNT` and, if different from the account name, `RUNEHIVE_EXPERIMENT_PASSWORD` in the host environment. Keep credentials out of script source, logs and shared configuration.

By default the bot connects to `127.0.0.1`. When the server is on another machine or network, set `RUNEHIVE_EXPERIMENT_HOST` to its reachable address. The bot needs the ordinary web/cache service on port 8888 and game service on port 43594. Ctrl-C requests logout; an unconfirmed outcome is not proof that the character has logged out.

## Watch with the Character Monitor

Add `--monitor` when starting the same bot:

```sh
npm run bot -- --monitor
```

Open **http://127.0.0.1:4310/** on the machine running the bot. The experimental monitor shows the character's game view, current script, position and recent events. It is read-only: viewer game actions are discarded, and the monitor mirrors the existing session rather than creating a second login. The FPS value is the graphical client's own estimate in your browser. If replay becomes unavailable, the bot continues without a game view.

Each viewer runs the pinned graphical client in their browser; no Chromium installation is needed on the bot host. The browser receives rekeyed player-visible packets and ordinary client assets. The monitor has **no authentication or HTTPS** and can expose account name, script source, chat, position and other sensitive game information. If the account name equals its password, the password is exposed too. Keep it on loopback or use a trusted private tunnel. If the bot runs in an isolated workspace, its `127.0.0.1` is not necessarily your browser's machine; forward the port privately from that workspace. `npm run experiment:monitor` is a compatibility alias for the monitored bot command. For a preview without a game session, use `npm run experiment:monitor:demo`.

The launcher runs one built-in script (the default walking loop, idle observation with `--idle`, a single short walk with `--walk`, or one tree interaction with `--tree`), not arbitrary bots. See the [headless client](packages/headless-client/README.md) and [Character Monitor](packages/headless-monitor/README.md) for API contracts, configuration and limitations.

## Documentation

- [Documentation index](docs/README.md): roadmap, milestone briefs, system docs, and guides.
- [Project goals and constraints](docs/project-goals.md): goals, non-goals, and the Revision 274 completeness requirement.
- [Roadmap](docs/roadmap.md): the milestones, success scenarios, and open questions.
- [Local development](docs/guides/local-development.md): prerequisites and troubleshooting.
- [AGENTS.md](AGENTS.md): instructions for AI coding agents working in this repo.
