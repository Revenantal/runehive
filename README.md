# Runehive

Autonomous AI agents that learn to play a RuneScape world by playing it.

Runehive runs on a privately hosted [LostCity](https://github.com/LostCityRS) server, targeting historical **Revision 274**. Agents log in as ordinary players and discover the world through play, without a preloaded world map or wiki knowledge. A web Control Center is planned to show what they do and why.

> **Status:** Early development. A headless client can log in, observe, walk and chop trees, and a Character Monitor shows its live game view in your browser. Autonomous play and the Control Center are not built yet. The planning docs describe intent, not a final spec. See [project goals](docs/project-goals.md) and the [architecture](docs/system/architecture.md).

## Quick setup

Requires Node.js 24 or newer and Git. Linux is the only supported platform: the planned sandbox for generated scripts uses Linux namespaces ([decision 0018](docs/decisions/0018-sealed-child-process-for-generated-scripts.md)).

```sh
npm install                # dev tooling and Git hooks
npm run runehive -- init   # fetch the pinned LostCity sources into lostcity/
npm run runehive -- status # check the existing server first
npm start                  # only if status says "stopped"
```

Open http://localhost:8888/rs2.cgi to play. Run only **one LostCity server** at a time; if status reports `remote`, use that server instead. See [local development](docs/guides/local-development.md).

## Helpful commands

| Command                              | What it does                                         |
| ------------------------------------ | ---------------------------------------------------- |
| `npm run runehive -- status`         | Show whether the LostCity server is running          |
| `npm start` / `npm stop`             | Start or stop local services in the background       |
| `npm run bot`                        | Run the headless client (see below)                  |
| `npm run bot -- --monitor`           | Run it with the Character Monitor on port 4310       |
| `npm run runehive -- bot [--monitor]`| Same bot, through the `runehive` command             |
| `npm run experiment:monitor:demo`    | Preview the monitor with synthetic data, no server   |
| `npm test`                           | Run the automated suite (no server or credentials)   |
| `npm run check`                      | Lint, format, typecheck and test; required to commit |
| `npm run docs:sync`                  | Regenerate status charts from front matter           |

## Packages

### Headless client: `packages/headless-client`

A TypeScript client that connects to LostCity like any ordinary player. Short scripts perceive and act through a small documented API: `position()`, opt-in `walkTo()`, and `nearbyLocations()` with `interact()`. The host owns credentials and lifecycle, and uncertain outcomes are reported as `unknown` rather than guessed. Docs: [package README](packages/headless-client/README.md).

```sh
npm run bot                    # default: walk two tiles away (north, or south at a zone edge) and back
npm run bot -- --idle          # observe only, no movement
npm run bot -- --walk          # one short walk, then observe
npm run bot -- --tree          # one chop on the nearest tree (real game action)
```

These perform real movement, so use a disposable account. Without one configured, the host generates a name and password in memory (the server must allow auto-registration). To use an existing account set `RUNEHIVE_EXPERIMENT_ACCOUNT` and, if different, `RUNEHIVE_EXPERIMENT_PASSWORD`. Set `RUNEHIVE_EXPERIMENT_HOST` when the server is on another machine; it needs ports 8888 (web/cache) and 43594 (game). Ctrl-C requests logout, though an unconfirmed result is not proof the character logged out.

### Character Monitor: `packages/headless-monitor`

A developer tool that shows what the bot is doing: the live game view, the running script with syntax colors, position, and a filterable event table. Each viewer's browser runs the pinned graphical client against a replay of the bot's single session, so no Chromium is needed on the host and the toolbar FPS is the client's own. Docs: [package README](packages/headless-monitor/README.md) and [CLI guide](packages/headless-monitor/docs/cli.md).

```sh
npm run bot -- --monitor       # then open http://127.0.0.1:4310/
npm run bot -- --dev --debug   # monitor with opt-in script tracing (can slow execution)
npm run experiment:monitor:demo
```

**Anyone who can reach the monitor can view and control the character**: clicks and keys in a viewer's game view act through the bot's session (the monitor prints this notice at start). It has **no authentication or HTTPS** and exposes the account name (and the password if they match), script source, chat and position. Human input appears as `human-input` events and makes any pending bot action `unknown`. Keep it on loopback or a trusted private tunnel; if the bot runs in an isolated workspace, forward port 4310 privately.

### Agent runtime: `packages/agent-runtime`

Reserved for the goal, approach and execution layers, plus Discovery Memory. Not implemented yet.

## Documentation

- [Documentation index](docs/README.md): roadmap, milestone briefs, system docs and guides.
- [Project goals and constraints](docs/project-goals.md)
- [Roadmap](docs/roadmap.md)
- [Local development](docs/guides/local-development.md)
- [AGENTS.md](AGENTS.md): instructions for AI coding agents working here.
