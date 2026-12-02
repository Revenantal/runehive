# Character Monitor CLI

[Character Monitor](../README.md) · [Local development](../../../docs/guides/local-development.md)

Run commands from the repository root. The monitor attaches to the bot's ordinary-player session; it is not a separate game login. Check `npm run runehive -- status` before starting anything and use the existing server. Do not run two bots on the same account.

```sh
npm run bot -- --monitor --idle
npm run bot -- --dev --debug --idle
npm run runehive -- bot --monitor --idle  # equivalent launcher
npm run experiment:monitor:demo           # synthetic; no game server
```

Open <http://127.0.0.1:4310/> after the bot says the monitor is listening. Ctrl-C requests logout; an uncertain result does not confirm logout. The monitor ends with the bot. An open browser reconnects automatically if the monitor returns, but a new browser cannot open its page while the monitor server is stopped.

## Flags

Pass flags after `npm run bot --`. Use at most one script flag; without one, the bot runs the walking loop. `--help` must be used alone.

| Flag | Meaning |
| --- | --- |
| `--help` | Show the command's usage and exit. |
| `--monitor` | Start the Character Monitor with the bot. |
| `--dev` | Alias for `--monitor`; do not combine the two. |
| `--debug` | Enable script line tracing and bounded variable snapshots. Requires `--monitor` or `--dev`; can slow scripts. |
| `--dev-grants` | Enable debug-only item grants using separate dev credentials; off by default. Requires the approved staff account and does not itself enable the monitor. |
| `--idle` | Stay logged in without scripted actions. |
| `--walk` | Attempt one nearby walk. |
| `--walk-loop` | Walk back and forth in the current zone; this is the default. |
| `--tree` | Attempt one tree interaction. |
| `--harass-hans` | Wait for Hans, talk, and repeat after the conversation. |

Except for `--idle`, scripts perform real game actions. With the monitor enabled, the picker can start or stop a committed sample; stopping a script keeps the character logged in with keepalives. Human input or cancellation can leave an action's outcome unknown.

## Configuration

The bot loads an optional `.env` from the working directory. Existing exported environment variables take precedence. Keep `.env` private and Git-ignored; do not put credentials in commands, scripts, logs or committed files. See [configuration and secrets](../../../docs/standards/configuration-and-secrets.md).

| Variable | Purpose |
| --- | --- |
| `RUNEHIVE_EXPERIMENT_HOST` | Existing game host; defaults to `127.0.0.1`. |
| `RUNEHIVE_EXPERIMENT_ACCOUNT` | Ordinary-player account name. If unset, the bot generates a disposable account and password; the server must permit registration. |
| `RUNEHIVE_EXPERIMENT_PASSWORD` | Account password. If omitted with an account, the account name is used as the password. A password alone is invalid. |
| `RUNEHIVE_MONITOR_BIND` | Monitor bind address; defaults to `127.0.0.1`. |
| `RUNEHIVE_MONITOR_PORT` | Monitor port, 1–65535; defaults to `4310`. |
| `RUNEHIVE_DEV_ACCOUNT` | Separate approved staff account for debug grants. |
| `RUNEHIVE_DEV_PASSWORD` | Password for that dev account. Both dev variables and `--dev-grants` are required for grants. |
| `RUNEHIVE_SCRIPT_START_DELAY_MS` | Optional delay before starting the script, 1–300000 milliseconds. |

The account name is visible in the monitor. If it is also the password, viewers can infer the password. The monitor has **no authentication or encryption** and exposes the game view, events and script; anyone who can reach it can control the character. Keep it on loopback or a trusted private tunnel. If grants are enabled, viewers can request them too.

When the bot runs in a VM or container, `127.0.0.1` means that environment's loopback, not the host's. A VS Code forwarded port can make the monitor available on your desktop's localhost without creating a listener on the server host. Opening a host firewall or forwarding a public port to the host will not bridge that gap. Prefer a private port forward that reaches the bot's loopback.


## Game view and troubleshooting

The bot prints whether the ordinary-player session was accepted. A blank or unavailable game view does not necessarily mean the bot is disconnected: the renderer depends on a bounded replay of received packets (8 MiB or 65,536 packets). Overflow, a framing problem or disconnect makes that replay unavailable. Restarting the bot starts a new replay and discards the old one; it does not preserve history. The event table and position are observations, not proof of a completed action.

If login fails, verify the game host, account and password in `.env` and check for exported variables overriding them. The bot does not print credentials or a detailed login reason. If the account is already connected elsewhere, stop that session before retrying. Debug grants require a **separate**, owner-approved staff account; never grant agent characters staff privileges.

The timeline is a read-only reconstruction of retained packets. It is lost when the session ends or the replay becomes unavailable. Camera movement is local to each viewer; supported gameplay input is sent through the bot's session. Game text and other player-visible data may be exposed to viewers.
