# Character Monitor

See a headless character's game view, script and events in your browser. You can also control the character and switch between the built-in sample scripts. The monitor uses the bot's existing game session; it does not log in a second player.

> **Private development only:** there is no authentication or HTTPS. Anyone who can reach the monitor can view and control the character, including using dev grants if enabled. Keep it on loopback or a trusted private tunnel.

## Getting started

Requires Node.js 24+, installed dependencies and an existing LostCity server. Check `npm run runehive -- status` first; do not start a second server. Configure the game host and account in the Git-ignored `.env` or your environment, then run from the repository root:

```sh
npm run bot -- --monitor --idle
```

Open <http://127.0.0.1:4310/>. The bot stays connected until Ctrl-C; `--idle` does not move it. Stop or switch scripts in the monitor without logging out. To preview the interface without a server, run `npm run experiment:monitor:demo` instead.

| Command | Purpose |
| --- | --- |
| `npm run bot -- --monitor --idle` | Observe without bot-initiated movement |
| `npm run bot -- --dev --debug --idle` | Monitor with optional script line tracing |
| `npm run bot -- --help` | Show launch options |

See the [CLI guide](docs/cli.md) for every flag, configuration, examples and troubleshooting. The game view uses a bounded in-memory replay and can become unavailable during a long session; it is not a durable recording.
