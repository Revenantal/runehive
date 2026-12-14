# Character Monitor CLI

[Character Monitor](../README.md) · [Local development](../../../docs/guides/local-development.md)

Run commands from the repository root. The monitor attaches to each bot's ordinary-player session; it is not a separate game login. Check `npm run runehive -- status` before starting anything and use the existing server. Do not run two bots on the same account. `npm run experiment:monitor:demo` previews the interface with synthetic data and no game server.

Open <http://127.0.0.1:4310/> after the service says the monitor is listening. An open browser reconnects automatically if the monitor returns.

## Bot service with a shared monitor

The bot service runs several independent bots under one optional monitor. Each bot is its own ordinary-player session in its own process. The bot name is its game login name; no accounts are created.

```sh
runehive bot-service start --monitor [--debug]   # --dev is an alias for --monitor
runehive bot-service bot start test              # prompts for the password, hidden
runehive bot-service bot start adrian
runehive bot-service bot list
runehive bot-service bot restart test            # stop, then start again; needs a stored account
runehive bot-service bot stop test
runehive bot-service bot recover test            # read-only observation, if recovery is required
runehive bot-service bot evidence test           # inspect the private recovery marker
runehive bot-service bot acknowledge test --confirm-uncertain  # only after operator review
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
- The monitor has no authentication or encryption. With `--dev-grants` (see Flags), anyone who can reach it can also request debug item grants for the characters.
- Before a worker is launched, the service writes an owner-only, Git-ignored marker in `.runehive/recovery/`. It survives service restart, even if the manager never observed login. Script-initiated walks record a destination and action ID before dispatch, and recognized arrival or known-unsent outcomes afterward. Script-initiated NPC, dialogue, inventory, location, ground-item and interface interactions record only a category before dispatch ([decision 0025](../../../docs/decisions/0025-durable-interaction-evidence.md)). Script-initiated public chat records an action ID before dispatch and `sent` or known-unsent afterward; the marker never stores the message text, and `sent` means only that the local write completed—not that the message was delivered or seen. On confirmed logout, the marker is archived automatically if all tracked actions settled and no untracked gameplay action was attempted. Archives retain the latest 64 settled actions and a dropped-record count. An unresolved tracked action, another untracked gameplay action, or an unknown logout retains the marker; viewer input does not ([decision 0028](../../../docs/decisions/0028-viewer-input-does-not-hold-recovery-markers.md)), even if logout later closed. A debug item grant is tracked durably and holds the marker while unresolved, even though it uses a separate staff login ([decision 0037](../../../docs/decisions/0037-durable-debug-grant-recovery.md)); the run stays marked as not clean evidence. Such accounts appear as `recovery-required`; ordinary `bot start` and `bot restart` refuse them. Earlier marker versions remain valid without invented action details.
- For a marked account, start the service with `--monitor` and use `bot recover <name>` with a stored account. It makes at most three bounded login attempts and, if accepted, opens a fresh, **read-only** session for at most 60 seconds. No active scripts, event scripts, viewer input or grants are enabled; position and other available views are reconstructed from the new session. Monitor availability does not guarantee that every observation is known or that the old action has stopped. The prior marker remains even if this session logs out cleanly; no old action is replayed.
- On an unexpected loss of a connected gameplay worker, the running service makes up to three automatic **read-only** recovery attempts, starting after 11 seconds and spaced 15 seconds apart. It needs the monitor to be available; no gameplay script or action is resumed. The credential used to start the worker remains only in service memory for these attempts and is discarded after recovery, exhaustion, operator stop or service shutdown. Restarting the service loses any scheduled attempts; the durable marker remains. An operator stop or explicit acknowledgment cancels pending attempts.
- `bot evidence <name>` shows the credential-free marker, including a pending walk and any fresh recovery observation at its destination. A match does **not** prove that the request was sent, when arrival happened, or that follow-on is safe; it never automatically clears the marker. After inspecting the character and deciding how to proceed, an operator may run `bot acknowledge <name> --confirm-uncertain`. This archives the marker and permits a future start; it does **not** claim the old action succeeded, failed or stopped. Acknowledgments are durable decision records under `.runehive/recovery/acknowledged/`. Never acknowledge just to bypass an unresolved risk. Corrupt or inaccessible recovery storage fails closed.
- `bot restart` also requires a confirmed `closed` logout, and will refuse if a recovery marker remains. For a clean action-free session it waits about 8 seconds before attempting login and retries up to twice.
- Stopping a bot or the service requests logout and waits a bounded time. A forced stop or a missing close is reported as `logout: unknown`; do not read it as confirmed.
- **Event scripts** ([decision 0021](../../../docs/decisions/0021-event-scripts.md)) react to host-evaluated triggers, such as another player saying the character's name. Pick a bot in the monitor and use the Event scripts panel to equip up to eight; the panel shows each script's priority, state and how often it fired. Equipped sets reset when a bot restarts. With `RUNEHIVE_SEALED_SAMPLES=1` the fixed event handlers also run in the sealed wall. NPC `talkTo` and opt-in `devGive` count as actions for arbitration and handler budgets. An untracked interaction that may have been sent but returns unknown blocks later automatic script and event-script actions in that session; explicit viewer control remains a separate human choice. Interactions are recorded durably by category only ([decision 0025](../../../docs/decisions/0025-durable-interaction-evidence.md)); an interaction with an unknown outcome stays pending.
- Only the committed sample scripts can be chosen. Generated scripts remain blocked: the sealed execution wall is not yet integrated for them. To experiment with running the fixed active samples inside the wall, set `RUNEHIVE_SEALED_SAMPLES=1` in `.env` before starting the service. The wall self-check must pass before login; failure never falls back to unsealed execution. Line-by-line script debugging is unavailable for sealed active samples. Fixed event handlers also run in the wall with this setting; otherwise they run in the worker.

## Flags

| Flag | Meaning |
| --- | --- |
| `--monitor` | Start the shared Character Monitor with the service. |
| `--dev` | Alias for `--monitor`; do not combine the two. |
| `--dev-grants` | Enables debug-only item grants ([decision 0016](../../../docs/decisions/0016-debug-item-grants.md)) through a **separate staff account** from `RUNEHIVE_DEV_ACCOUNT` and `RUNEHIVE_DEV_PASSWORD` in `.env`. Requires `--monitor` or `--dev`. The credentials reach the service only over its private start message, never its environment or command line. The Give-item dialog appears for the selected character and any request marks that run as not clean evidence. Item names are lowercase game names such as `logs`; the staff account never becomes a bot and is never granted to an agent. Off by default. |
| `--debug` | Enable script line tracing and bounded variable snapshots. Requires `--monitor` or `--dev`; can slow scripts. |

Each bot starts with `general/idle.mjs`; the monitor picker starts or stops any committed sample listed in `tools/headless-client/script-catalogue.mjs`, grouped in the picker by category folder (General, Navigation, Chat, Skilling, Dialogue, Random Events) without logging out. Stopping a script keeps the character logged in with keepalives. Human input or cancellation can leave an action's outcome unknown.

## Configuration

The service loads an optional `.env` from the repository root when it starts. Existing exported environment variables take precedence. Keep `.env` private and Git-ignored; do not put credentials in commands, scripts, logs or committed files. See [configuration and secrets](../../../docs/standards/configuration-and-secrets.md).

| Variable | Purpose |
| --- | --- |
| `RUNEHIVE_EXPERIMENT_HOST` | Existing game host; defaults to `127.0.0.1`. |
| `RUNEHIVE_MONITOR_BIND` | Monitor bind address; defaults to `127.0.0.1`. |
| `RUNEHIVE_MONITOR_PORT` | Monitor port, 1–65535; defaults to `4310`. |
| `RUNEHIVE_DEV_GRANT_EXPECTED_ITEMS` | Optional operator-verified JSON mapping from debug command names to numeric item IDs for the pinned game revision, for example `{"example_item":123}` (illustrative only). Empty by default. Used only by the dev-grant host, not scripts or agents; an incorrect mapping can cause a misleading settlement. |

The account name is visible in the monitor. If it is also the password, viewers can infer the password. The monitor has **no authentication or encryption** and exposes the game view, events and script; anyone who can reach it can control the character. Keep it on loopback or a trusted private tunnel. If grants are enabled, viewers can request them too.

When the bot runs in a VM or container, `127.0.0.1` means that environment's loopback, not the host's. A VS Code forwarded port can make the monitor available on your desktop's localhost without creating a listener on the server host. Opening a host firewall or forwarding a public port to the host will not bridge that gap. Prefer a private port forward that reaches the bot's loopback.


## Game view and troubleshooting

The bot prints whether the ordinary-player session was accepted. A blank or unavailable game view does not necessarily mean the bot is disconnected: the renderer depends on a bounded replay of received packets (8 MiB or 65,536 packets). Overflow, a framing problem or disconnect makes that replay unavailable. Restarting the bot starts a new replay and discards the old one; it does not preserve history. The event table and position are observations, not proof of a completed action.

If login fails, verify the game host, account and password in `.env` and check for exported variables overriding them. The bot does not print credentials or a detailed login reason. If the account is already connected elsewhere, stop that session before retrying. Debug grants require a **separate**, owner-approved staff account; never grant agent characters staff privileges.

The timeline is a read-only reconstruction of retained packets. It is lost when the session ends or the replay becomes unavailable. Camera movement is local to each viewer; supported gameplay input is sent through the bot's session. Game text and other player-visible data may be exposed to viewers.

Debug grants require the bot service's durable recovery journal. The separate staff connection may be retained for five idle minutes between requests ([decision 0036](../../../docs/decisions/0036-idle-debug-grant-session.md)). The host records intent before submission and gates further actions. With an operator-verified expected item ID, it may settle only after a known baseline remains unchanged through submission and a single later backpack packet shows exactly the requested count increase with all other items unchanged. It reports `observed` only after the durable settlement succeeds. Without this evidence, including cancellation or a packet arriving before the submission acknowledgment, the grant stays gated and needs operator recovery. Observation is practical evidence, not proof of causation: an unrelated or delayed packet can look identical. The debug bank-fill script needs verified IDs for its items and stops on uncertainty; it does not infer IDs from display names.
