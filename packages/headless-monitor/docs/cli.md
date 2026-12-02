# Character Monitor CLI

[Character Monitor](../README.md) · [Local development](../../../docs/guides/local-development.md)

Run commands from the repository root. The monitor attaches to the bot's ordinary-player session; it is not a separate game login. Check `npm run runehive -- status` before starting anything and use the existing server. Do not run two bots on the same account.

```sh
npm run bot -- --monitor
npm run bot -- --dev --debug
npm run bot -- --monitor --script solve-box.mjs
npm run runehive -- bot --monitor         # equivalent launcher
npm run experiment:monitor:demo           # synthetic; no game server
```

Open <http://127.0.0.1:4310/> after the bot says the monitor is listening. Ctrl-C requests logout; an uncertain result does not confirm logout. The monitor ends with the bot. An open browser reconnects automatically if the monitor returns, but a new browser cannot open its page while the monitor server is stopped.

## Bot service with a shared monitor

The bot service runs several independent bots under one optional monitor. Each bot is its own ordinary-player session in its own process. The bot name is its game login name; no accounts are created.

```sh
runehive bot-service start --monitor [--debug]   # --dev is an alias for --monitor
runehive bot-service bot start test              # prompts for the password, hidden
runehive bot-service bot start adrian
runehive bot-service bot list
runehive bot-service bot stop test
runehive bot-service status
runehive bot-service stop                        # stops every bot, then the service
```

- Check `npm run runehive -- status` first and use the existing server; the service never starts LostCity.
- Use `npm run runehive -- bot-service ...` unless `runehive` is on your `PATH` (for example after `npm link` in this checkout; that changes your global installation, so do it yourself).
- **Stored accounts ([decision 0020](../../../docs/decisions/0020-private-bot-account-file.md)):** `runehive bot-service account add <name>` (hidden prompt), `account list` (names only) and `account remove <name>` manage `.runehive/accounts.json`, a Git-ignored plaintext file that must be mode `0600` and owned by you. `bot start <name>` uses a stored password and otherwise prompts. Store only low-value disposable accounts; any process running as you can read the file, and encrypted storage does not exist.
- Otherwise passwords are read from a terminal prompt without echo and travel only over a private same-user local socket and process pipe. They are never accepted as arguments or environment variables. A non-interactive terminal is refused. Persistent or encrypted credential storage does not exist.
- Control is a Unix socket under `$XDG_RUNTIME_DIR` (or the system temp directory) in `runehive-<uid>-<checkout hash>/bot-service/` (directory `0700`, socket `0600`). It is not inside the checkout because some mounted workspace filesystems, such as virtiofs, cannot hold sockets. Any process running as your user can use it; other users cannot. A stale directory after a crash is refused rather than deleted; remove that `bot-service` directory yourself once you are sure the service is gone.
- With `--monitor`, one monitor starts on `RUNEHIVE_MONITOR_BIND`/`RUNEHIVE_MONITOR_PORT`. Select a character in the page; its game view, timeline, events, script picker and input go only to that bot's current run. Switching closes the previous view, and requests that finish late are ignored. A bot that is stopped stays listed as stopped.
- The monitor failing, or a bot's replay overflowing, makes only the view unavailable; the bots stay logged in. Stopping one bot does not affect the others.
- At most 8 bots run at once, logins are paced two seconds apart, and at most 16 replay viewers connect across the whole monitor.
- The monitor has no authentication or encryption. It does not offer debug item grants; `--dev-grants` is not available through the service.
- Stopping a bot or the service requests logout and waits a bounded time. A forced stop or a missing close is reported as `logout: unknown`; do not read it as confirmed.
- Only the committed sample scripts can be chosen. Generated scripts remain blocked until the sealed execution wall is built.

## Flags

Pass flags after `npm run bot --`. `--help` must be used alone.

| Flag | Meaning |
| --- | --- |
| `--help` | Show the command's usage and exit. |
| `--monitor` | Start the Character Monitor with the bot. |
| `--dev` | Alias for `--monitor`; do not combine the two. |
| `--debug` | Enable script line tracing and bounded variable snapshots. Requires `--monitor` or `--dev`; can slow scripts. |
| `--dev-grants` | Enable debug-only item grants using separate dev credentials; off by default. Requires the approved staff account and does not itself enable the monitor. |
| `--script <name>` | Start with a specific committed sample script (e.g. `idle.mjs`, `walk-loop.mjs`, `solve-box.mjs`). Defaults to `idle.mjs`. |

All committed sample scripts are listed in `tools/headless-client/script-catalogue.mjs`. With the monitor enabled, the picker can start or stop any committed sample without restarting the bot; stopping a script keeps the character logged in with keepalives. Human input or cancellation can leave an action's outcome unknown.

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
