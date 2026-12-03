# Character Monitor

See a headless character's game view, script and events in your browser. You can also control the character and switch between the built-in sample scripts. The monitor uses the bot's existing game session; it does not log in a second player.

> **Private development only:** there is no authentication or HTTPS. Anyone who can reach the monitor can view and control the character, including using dev grants if enabled. Keep it on loopback or a trusted private tunnel.

## Getting started

Requires Node.js 24+, installed dependencies and an existing LostCity server. Check `npm run runehive -- status` first; do not start a second server. Configure the game host and account in the Git-ignored `.env` or your environment, then run from the repository root:

```sh
npm run runehive -- bot-service start --monitor
npm run runehive -- bot-service bot start <name>
```

Open <http://127.0.0.1:4310/>. Each bot starts idle; stop or switch scripts via the monitor picker without logging out. To preview the interface without a server, run `npm run experiment:monitor:demo` instead.

| Command | Purpose |
| --- | --- |
| `bot-service start --monitor` | Start the service with one shared monitor |
| `bot-service start --monitor --debug` | Add optional script line tracing |
| `bot-service bot start <name>` / `stop <name>` / `list` | Manage independent bots |

See the [CLI guide](docs/cli.md) for every flag, configuration, examples and troubleshooting. The game view uses a bounded in-memory replay and can become unavailable during a long session; it is not a durable recording.

### Icon attribution

Monitor icons use [Lucide](https://lucide.dev/), copyright 2026 Lucide Icons and
Contributors, under the ISC license. See [LUCIDE-LICENSE](LUCIDE-LICENSE),
including attribution for icons derived from Feather.
