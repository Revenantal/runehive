---
title: "Revise the headless Character Monitor"
status: in-progress
milestone: M2
system: [headless-client-modules]
---
# Revise the headless Character Monitor

[Roadmap](../roadmap.md)

<!-- status:start -->
- **Status:** In progress
- **Milestone:** [M2 · Build the Headless Client](../milestones/headless-client.md)
- **System docs changed:** [Headless client modules](../system/headless-client-modules.md)
<!-- status:end -->

## Why

The [Character Monitor](../research/headless-client/37-character-monitor.md) has become the owner's main tool for watching and debugging a bot and for reading the code it runs. The owner listed ten changes: a native-size view, an overlay bar, a code panel with a live line and debug values, a bottom event table with filters, about 30 FPS, camera control, tab selection, simple `runehive` commands, and shared access to the monitor.

This plan records an **investigation only**. Nothing here is built. Each item lists what exists today, what was measured or read, the concerns, and a recommendation. The recommendations are proposals for the owner to accept, change or reject, and the monitor stays a trusted-development prototype until they do.

Measurements come from one idle bot on a shared four-CPU workspace with software rendering (no GPU). They show orders of magnitude, not benchmarks. The CDP experiment on the live renderer sent only keys and clicks that the mirror discards (see item 7), and I restored the view afterwards.

## Boundaries

- The monitor stays **human-only**. Its pixels, events and code must never become an input to an agent: the screen shows undiscovered map, and discovery-first mapping ([decision 0010](../decisions/0010-discovered-shared-world-map.md)) forbids that.
- Viewing never changes game state. Control is a separate, explicit path: the owner's live takeover (item 9A) sends ordinary player packets through the bot's own session. It is a debugging action, not an agent capability, and it must be recorded (item 5) and must never be counted as the bot's own evidence.
- No new dependency without owner approval ([dependencies](../standards/dependencies.md)). Today only `prismjs` 1.30.0 is used.
- Application code in `packages/` may not read the clock directly ([time, IDs and determinism](../standards/time-ids-determinism.md)). Event timestamps need an injected clock.

## Findings by wish

### 1. Native 1× resolution

**Owner decision:** set a fixed absolute width and height equal to the client's (765×503). No scaling, no zoom toggle.

**Today.** The renderer draws a fixed 765×503 canvas. The browser shows it in `.scene img { width: 100%; object-fit: contain }`, so the image is stretched to the left column. `image-rendering: pixelated` is already set, so the fuzziness is non-integer scaling, not a blur filter.

**Notes.**
- On a HiDPI display or with browser zoom, 765 CSS pixels still cover more device pixels. This is accepted.
- A fixed left column leaves little room for the code panel on a narrow screen (about 600 px at 1366 wide). The layout still needs a minimum width.

### 2. Overlay bar

**Today.** A bar above the image shows the selector, session, position, last known position, a target refresh rate and the connection state.

**Concerns.**
- An overlay hides game pixels, and the top-left corner shows the hover text (for example "Chop down Oak"), which is useful when debugging. The right end sits over the compass.
- Hiding **last known** and **connection** would remove the stale cues. If the stream drops, the frame freezes and looks like a frozen game. Fold both into the state indicator: position shown dimmed with a "stale" badge, and a loud banner when the event stream is disconnected.
- "FPS" must say what it measures: the client's drawn frames, the frames delivered to this browser, or a target. Show the delivered rate, and optionally the client's. The current label is only a target, and the monitor says so.
- The overlay must not capture the mouse (needed for item 8) except over the selector. Keep it DOM, not baked into the pixels, so a saved frame stays pure evidence.

**Recommendation.** A thin, semi-transparent strip over the top of the canvas that fades out on mouse-leave and can be pinned. Keep the state cues above.

### 3. Code panel on the right, no "current step"

**Today.** `script.source` comes from the file named by `sourceUrl` (now the sample scripts in `tools/headless-client/scripts/`: `idle.mjs`, `walk.mjs`, `walk-loop.mjs` and `tree.mjs`), highlighted with local Prism. The step is free text set by the script through `reporter.setStep`.

**Concerns.**
- Dropping the step removes the only place that explains **why** the script is waiting (for example "Waiting 60s so the view can be opened"). That text should become an event (item 5), not disappear.
- "The code that's being injected" is not defined yet, because generated-script execution is unimplemented. The monitor must show the **exact text executed**, with a content hash, so the code and the highlighted line cannot drift apart. Today it shows a file the runner imported separately.
- Prism's JavaScript grammar does not cover TypeScript. A future TypeScript script needs transpilation, and then line numbers need a source map, or the displayed text must be the transpiled output.
- The 65,536-character source limit is resent in **every** snapshot to every viewer (item 5).

**Recommendation.** Send the script once per run (name, hash, text) and refer to it by hash afterwards.

### 4. Current line and debug values

**Owner decision: dropped for now.** The options (wrapping the `player` API to highlight the last call, rewriting source, or using the inspector) did not give the owner the behavior they wanted, which is a live highlight of every executing line. The code panel (item 3) shows the script text only. Revisit if generated-script execution makes per-line reporting practical. The earlier findings are in the git history of this plan.

### 5. Event table at the bottom, with filters

**Today.** `record(text, level)` stores `{ sequence, text, level }`, at most 100 per character. `sequence` is the monitor's publish version, not a per-character counter, so numbers jump. Text such as "backpack slot 17: item none x0 -> item 1511 x1" is built by the script, so a filter cannot reliably tell a message from an experience gain.

**Needed.** A structured event: `{ sequence, timestamp, type, name, details, level }`.

- **Types** follow the evidence the client already has: `session`, `position`, `movement`, `interaction`, `message`, `experience`, `inventory`, `script`, `renderer`, `error`. `GameEvidence` already provides messages, experience and backpack changes as data, so the table should use those, not parse the strings.
- **Details** are a bounded key/value object, rendered as a compact expandable cell.
- **Timestamp** comes from a clock injected by the host. It is monitor time, not a game tick, and the table must say so.
- **Filters** like the Chrome console: a text box (with `-term` to exclude), type chips, level toggles and a "hide noisy" default. Filtering should happen in the browser over a larger buffer.

**Concerns.**
- 100 events is too few once movement and messages are logged. Use a ring of about 1,000–2,000 and show how many were dropped.
- Per-publish cost: every event resends the whole snapshot (script source, up to 100 events) to every viewer. Send the script once, send position and state as a small message, and send events incrementally with an SSE `id` so a reconnecting viewer can resume.
- **Evidence disappears when the run ends.** `runCharacter` removes the character and its events as soon as the script finishes or fails, which is when the owner most needs them. Retain the last run, marked stopped, for a bounded time or until replaced.
- Raw packet events would be extremely frequent. Keep them out unless a user asks for them.

**Recommendation.** Define the event schema and the incremental protocol before building the table. This is the largest and most shared change.

**Slice 2 implementation note.** The stream sends incremental per-run sequences while connected, but reconnects and backpressure resynchronize the bounded retained window rather than using SSE `id` / `Last-Event-ID`. The browser deduplicates by run and sequence; events evicted before resynchronization are unrecoverable. Details wrap in the table rather than expanding, and the local monitor clock is labeled in the column header.

### 6. About 30 FPS

**Superseded by 6A.** The screenshot pipeline cannot reach 30 FPS by polling (about 10 per second measured), and a pushed screencast would cost 2 to 8 MB/s per viewer. The client in the viewer's browser runs at the game's own rate (about 37 to 50 frames per second measured), so no frame-rate work is needed. The measurements are in [research note 37](../research/headless-client/37-character-monitor.md) and the spike note.

### 6A. Decision: run the client in the viewer's browser

Everything above comes from the monitor sending **pictures** of a game that a headless Chromium on the bot host draws. The picture is not needed. The monitor already feeds that Chromium a bounded replay of the session's server packets through a fake socket, and the pinned client builds the whole scene from those packets. The viewer's own browser can run the same client against the same fake socket.

**How it would work.** The monitor serves the verified, patched client bundle and the asset proxy it already has. Each viewer's page opens a stream of the replayed packets (already rekeyed with a fixed seed, so one recording serves every viewer) and runs the client in a canvas. Writes from the client go nowhere, exactly as today.

**What it changes.**

| | Screenshots (today) | Client in the viewer's browser |
|---|---|---|
| Frame rate | 10 per second | The client's own rate, about 37 to 50 |
| Network | 2 to 8 MB/s per viewer | Packets only. Expected to be kilobytes per second, but **not yet measured** |
| Host CPU | About half a core per character, plus a Chromium process | None. No Chromium on the host |
| Sharpness | Depends on PNG or JPEG | Exact: the canvas at 765×503 |
| Camera and tabs | Input injection through the DevTools Protocol, shared by all viewers | Native and local to each viewer. No input endpoint exists |
| Zombie Chromium processes | Present | Gone |
| Host requirements | `chromium` on the bot host's `PATH` | Node only. The viewer's own browser draws the game |
| Welcome window | A synthetic click | Drop the last-login packet from the replay, so it never opens |

**Removing Chromium from the host.** If the spike succeeds, delete the host-side renderer: `chromium-renderer.mjs`, `chromium-output.mjs`, `chromium-self-check.mjs`, `renderer-diagnostics.mjs` and their two test files, plus the `chromium` requirement, the `--no-proxy-server` workaround and the welcome-window click in the root README, the monitor README and research note 37. Until the spike succeeds, the host renderer stays.

**Concerns.**
- It reverses the earlier rule that only pixels, never packets, reach the viewer. Under the owner's security decision (item 11) this is acceptable and must be documented.
- A late viewer replays the whole session from login. The mirror caps the replay at 8 MiB and 65,536 frames, and overflow disables it. Idle traffic is small, but a long session needs measuring, and the cap must become a visible limit.
- Each viewer decodes the world on its own machine. The viewer needs a modern desktop browser, and 8 characters mean 8 clients in one page.
- Local clicks in the game view or the minimap would move the character on screen only (item 8). Put a transparent overlay over the game view and minimap that swallows clicks, and leave the tab strip live.
- Client versions: the patch is pinned by hash and fails closed. That stays.
- The page must run the unmodified-except-patched client; a future client update needs the same re-verification as today.
- **Spike result:** the stock client ran in a separate browser against the replay, several viewers at once, and the host decoded their cipher. See [research note 40](../research/headless-client/40-viewer-side-client-spike.md). It has not been tried in the owner's own browser, and nothing was forwarded to the game.
- **Game web port: decided, use a WebSocket dependency.** The client's on-demand worker needs a WebSocket to the game's web port. Rather than assume the viewer's browser can reach that port, the monitor proxies it, using the `ws` package (the owner prefers a dependency over a hand-written upgrade handler). The same server then carries the viewer's input, so the ordered `POST` path is replaced by one WebSocket per viewer.
  - **Checklist for the build commit:** `ws` 8.23.1, MIT (on the allowlist), last released 2026-11-27, no hard dependencies and no install scripts (`bufferutil` and `utf-8-validate` are optional native speed-ups and stay uninstalled). It does not ship types, so a typed use needs `@types/ws` (also MIT) or the use stays in untyped `tools/` code. Alternatives considered: a hand-written upgrade and frame handler (about 150 lines of security-sensitive code), and native servers (extra build steps).
  - The final package and version are confirmed in that commit, per the dependency standard.

### 7. Camera movement, and 8. Selecting tabs

**Settled by 6A.** The camera and the tabs are client-local and run in each viewer's own browser, so every viewer has its own view and no host involvement is needed. The spike confirmed both. A tab click sends no tab packet, only a mouse-click event. Tab contents that depend on the server (the skill guide, quest entries) respond only under takeover (9A).

### 9. Input channel design

**Settled by 6A and 9A.** Viewer input stays in the viewer's browser, and game actions follow 9A over the WebSocket. The screenshot-era design (input injection through the DevTools Protocol) is not used.

### 9A. Decision: live takeover of the character from the viewer

**Owner decision:** do not gate the viewer's input. Whatever the viewer's client does is sent to the game as ordinary player input through the bot's session, so the owner can move the character, interrupt a running script and break its situation on purpose to see how the code reacts. The client in the viewer's browser (6A) already produces the right packets.

**How it would work.**
- The viewer's fake socket stops discarding its client's outgoing bytes and sends them to the monitor in order, tagged with a per-viewer stream id and a sequence number. The monitor gains one write endpoint. Node 24 has no built-in WebSocket server, so this is ordered `POST`s unless the owner approves a dependency.
- The patched client seeds its outgoing cipher with fixed values (the first two seeds are already forced to 0 in the pinned bundle). The host can therefore decode each viewer's stream with its own cipher, in lockstep. **Confirmed by the spike** ([note 40](../research/headless-client/40-viewer-side-client-spike.md)): every packet decoded, including a variable-length walk click.
- The host splits packets using the client packet table (82 packets with fixed, one-byte or two-byte lengths) and forwards only an allow-list of **intent** packets after structural checks: walking, location, NPC, item, interface-button, dialogue, chat and modal-close actions. It re-encodes each with the **session's own cipher** and sends it through the same serialized write path the bot uses, so two writers cannot interleave bytes or corrupt the cipher.
- Housekeeping the client emits on its own is dropped: `MAP_BUILD_COMPLETE` (a replaying viewer would send one the server already received from the bot), `NO_TIMEOUT`, `IDLE_TIMER`, and mouse, camera and focus events. So is anything produced while the viewer is still catching up on the replay.
- An unknown opcode or a framing error stops forwarding for that viewer. It never guesses.

**What the bot must do (the important part).**
- **Evidence integrity.** Any viewer input while a bot action is pending makes that action's outcome `unknown`, with reason `human-input-observed`, and closes the same follow-on gates as other unknowns. A person walking the character onto the bot's destination must not read as `arrival-observed`.
- **Visibility.** Every forwarded packet becomes a `human-input` event (item 5) and the state shows whether a viewer has control. A run with human input is not clean evidence of bot behavior and research notes must label it.
- **Trackers stay correct** because position, inventory and evidence are read from server packets, whoever caused the change. That is what makes the "break it on purpose" test meaningful.
- **Limits still apply.** The fixed 12-tile perception square and the single-region walking assets do not follow a person who walks away. The bot should refuse or report `unknown`, which is the behavior worth testing.

**Concerns.**
- **Several controllers at once.** The owner wants anyone watching to be able to act. Each viewer has its own stream and decoder, and the session's single serialized writer already orders everything, so there is no lease and little extra work. Simultaneous inputs behave like two people on one account: last write wins, and every `human-input` event names the viewer. The bot treats all of them the same way (outcome `unknown`).
- **Security.** Anyone who can reach the port can act as the account: drop items, chat, log out, and send crafted bytes to the real server. The owner accepts this for a developer tool. Control is on whenever the monitor is on, and the CLI prints one notice at start (item 11). The allow-list and structural checks stay in the host anyway, because the browser sends untrusted bytes to the real server and a malformed packet could get the account dropped.
- **Ground rules.** A person using the ordinary protocol is an ordinary player and needs no server change, but takeover is outside the agent loop. The documentation must say it is a debugging tool.
- **Cipher lockstep.** Every client packet from a viewer must reach the host in order, or its stream cannot be decoded. A page reload starts a new stream.
- **Logout from the viewer** ends the session under the bot. The bot already treats a server close as an observation.
- **Not tried yet.** Decoding was verified, but nothing was forwarded to the game. Forwarding through the session's writer is the next step and needs the owner's approval for the live action.

### 10. `runehive` commands

**Today.** The bot and monitor are started through `npm run bot`, `npm run experiment:monitor`, `npm run experiment:monitor:demo` and `npm run experiment:headless`, with `RUNEHIVE_EXPERIMENT_*` and `RUNEHIVE_MONITOR_*` environment variables. `npm run runehive` offers `init`, `start`, `status`, `stop` and `monitor`.

**Concerns.**
- **Name clash.** `runehive monitor` already means the LostCity SQLite event watcher. The headless viewer needs a different name, or the existing one needs renaming. Renaming a documented command is breaking and should be the owner's call.
- The services commands (`start`, `status`, `stop`) manage LostCity. A bot is a different kind of process: an account session that must log out cleanly. A background bot needs `status` and `stop` with the same care (the SIGINT target, the monitor teardown and the zombie issue all showed up in manual runs).
- Account configuration uses an account name equal to its password. A command must not echo or log it ([configuration and secrets](../standards/configuration-and-secrets.md)).
- One-server rule: commands must not start a second LostCity.

**Accepted by the owner** (`runehive bot` works for them). Keep `npm run bot` as an alias.

| Command | Meaning |
|---|---|
| `runehive bot [--monitor] [--walk \| --tree]` | Same behavior as `npm run bot`, run in the foreground |
| `runehive bot --monitor --script <file>` | Later, for injected scripts |
| `runehive bot --monitor-demo` | The synthetic preview |
| `runehive monitor` | Unchanged (SQLite watcher) |

Keep `npm run bot` as an alias. Treat a background `bot start/status/stop` as a follow-up, because it needs lifecycle work.

### 11. Exposing the monitor to other people

**Owner decision:** this is a developer tool on a private server with disposable accounts, so exposure is not a major concern. No UI banners, tokens or host checks are planned. When the bot runs with `--monitor`, the CLI prints one notice at start, for example: `Character Monitor is open to anyone who can reach <address>: they can view and control this character.` The existing "read-only, no authentication" start line is no longer true and must change. Everything else is documentation, so viewers know what they are seeing.

**What a viewer can see**

| Data | Where | Note |
|---|---|---|
| Game pixels | `/frame` today; the viewer's own client under item 6A | The chat line shows the account's display name ("Test:" in current frames). Account names equal passwords here, so a viewer learns the login. Also visible: other players' chat, private messages, friends list, surroundings and position |
| Position, session, events | `/events` | Coordinates and event text written by the script |
| Script source and debug values | `/events` | Source is a repository file today. Script text only; debug values were dropped (item 4) |
| Game packets | Renderer listener on `127.0.0.1:<random>/packets` today; the monitor itself under item 6A | The rekeyed server-to-client stream of the session, including the display name. Under 6A the packets go to every viewer's browser |

**Facts to document**
- `RUNEHIVE_MONITOR_BIND` accepts any address and the monitor has no authentication, TLS, `Host` check or per-client limit. Anyone who can reach the port sees everything above.
- A web page the owner visits can reach a loopback monitor through DNS rebinding. This is accepted.
- Sixteen viewer streams is a hard cap; one client can fill it.
- Sharing the monitor shares the login, so use disposable accounts.
- Under 6A the packet stream is exposed on the monitor port, not only on the bot host's loopback.

## Cross-cutting concerns

- **Contracts and tests change.** The read-only and `GET`-only tests and documents ([monitor README](../../packages/headless-monitor/README.md), the API reference, the root README) must be updated deliberately, with a decision record.
- **Layout.** At 1× the page is about 765 px for the game, with the code panel on the right and a full-width event table below. Define a minimum width and the narrow-screen behavior up front.
- **Cosmetic bug from the earlier welcome-window fix.** After the renderer closes the welcome window, the pointer stays at that spot, so hover text such as "Walk here" or "Chop down Oak" stays in the top-left corner. Moving the pointer off the canvas clears it (confirmed). A one-line follow-up, not part of this plan's builds.
- **Process lifecycle.** The zombie Chromium processes and the "Character Monitor stop failed" message noted earlier need a diagnosis before a busier renderer ships.
- **Rendering state is not game state.** Any changed or selected state in the renderer (camera, tab, hover) is local and must never be shown as information from the game.

## Build order

Each slice is independently reviewable and ends with its own check.

1. **Layout and native size** (items 1 to 3). The game view is a fixed 765×503, the bar is an overlay, the code panel fills the right side and stacks under the game on narrow windows. *Done when* the page renders at exactly 765×503 with the script text only, no "current step", and no scaling.
2. **Event model** (item 5 and its prerequisites). Structured events with type, name, details, an injected-clock timestamp and a per-character sequence, the incremental protocol, and the retained last run. *Done when* the table shows type, name, details and time, filters by type and text, and a stopped run stays visible until a new one starts.
3. **Viewer-side client** (item 6A). The viewer page, the `ws` dependency, the WebSocket proxy for the game's on-demand service, multi-viewer replay, and dropping the last-login packet. Then delete the host-side Chromium code, tests and documentation. *Done when* two viewers see the live game with no Chromium on the bot host, and the monitor and bot work with the host renderer removed.
4. **Live takeover** (item 9A). The viewer's packets are decoded, checked against an allow-list and sent through the session's writer, and the bot marks affected outcomes `unknown`. *Done when* a viewer's action reaches `test`, appears as a `human-input` event naming the viewer, and a pending bot action reports `unknown` with reason `human-input-observed`. The first live run needs the owner's go-ahead. **Status:** built and committed; the live forwarding was verified once ([research 41](../research/headless-client/41-viewer-control-live-test.md)), while the pending-action rule is unit-tested only.
5. **Commands and documentation** (items 10 and 11), at any point. *Done when* `runehive bot [--monitor] [--walk | --tree]` works, the CLI prints the exposure notice, and the READMEs describe what a viewer can see and do.

6. **Replay review and timeline** (after slices 4 and 5). Review the replay first: measure its real growth rate and which packet types dominate it, show replay usage in the monitor, and decide among a larger cap, trimming superseded state packets, or a snapshot encoder (any trimming must be proven by comparing a late viewer against a full-history viewer). A first [replay measurement](../research/headless-client/42-replay-and-catch-up.md) suggests the packet-count limit can dominate the byte cap. An initial **Synchronizing** overlay hides the viewer until the existing marker-and-empty-buffer control-readiness heuristic; this is not proof that visual animations or assets have settled. A disconnect or unavailable replay keeps the viewer hidden with an error. Long replays, multiple viewers, reconnects, a stronger visual readiness signal and a bounded timeout remain to be investigated. The initial timeline timestamps each packet with a host-injected clock and replays an in-memory prefix into a fresh, read-only viewer on each seek. It sits above Events and its hover tooltip shows nearby retained events as temporal associations, not causal claims. Live status and events remain live during review. Disk persistence is not implemented: recordings contain chat and positions, so persistence needs a retention and location decision under [data boundaries](../standards/data-boundaries.md). The client only runs forward, so each seek restarts and replays. Timeline playback shows what the client received, not ground truth. Seekable event rows now open their corresponding retained timestamp. **Owner decision:** the current in-memory, single-session replay and its existing limits are sufficient for now; a usage display, long-session comparisons and a stronger readiness signal are not required for this slice. These remain limitations rather than verified guarantees. **Status: done.**

Decision records: one for control (the "read-only" contract changes, at slice 4) and one for the `ws` dependency (at slice 3).

7. **Event coverage** (owner request). Today the monitor shows events only for what the bot's own `walkTo` and `interact` calls report, plus `human-input` packet kinds. The session already keeps an ordered evidence log (game messages, experience, backpack and worn-item slot changes), but nothing publishes it outside a bot action, so equipping, dropping or picking up, whether by the bot or a viewer, produces no event. Investigate what the client observes, publish ambient evidence from the host (never from scripts), label the inventory component (backpack, worn, bank), and decide which packets still need decoding (ground items, equipment-slot names, other inventories). Item names need the client configuration, which is already verified, and must not be preloaded game knowledge beyond what the ordinary client shows. **Decision:** the table gets a **Source** column with three values, `script` (a call the script made), `viewer` (a person's input) and `bot` (what the host observed or did); it is also a filter. A change the host observes is `bot` and is never attributed to a cause, so a viewer's equip shows as a `viewer` input event plus a separate `bot` slot-change event. **Status:** built: the column, the host's live evidence publishing, item names and container styles from the client's own verified configuration, and a plain "not observed" line under the events header. Not built: ground-item packets, so a pickup shows as a backpack slot gain and a drop as a slot loss. Awaiting a live equip check. *Done when* an equip, a drop and a pickup each appear as an event and the table says plainly which categories are not observed.
8. **Script cursor** (owner request). Investigate a cursor or highlight on the script panel showing where the running script is. It must not require scripts to call monitor-reporting functions. The [investigation](../research/headless-client/43-script-cursor.md) compares host-side instrumentation, inspector breakpoints and an awaited-player-call marker, with synthetic probes. Inspector reached non-player lines but substantially slowed a tight loop; a call marker misses control flow and timers. Source identity, wait semantics, coalescing and the lack of generated-code isolation remain important. **Owner clarification:** ideally highlight every executing line, with awaits naturally visible longer, and optionally inspect local values such as `start`. The owner wants `--dev` to enable the Character Monitor and `--debug` to enable line-by-line debugging and following; debug-only item grants remain a separate explicit privilege. **Status:** an opt-in inspector prototype highlights the last observed executable line, follows it in the source view and displays bounded, allowlisted sample locals. `--dev --debug` enables it; `--monitor --debug` also works. It verifies the exact module source, coalesces updates, clears on script switches, and exposes no breakpoint controls. Synthetic tests cover the walk await and `start` values; a live browser check showed the cursor and walk-loop variables. Fast lines may be skipped, imported helper modules are not traced, timing can change substantially, and arbitrary variables and generated-code isolation remain future work.
9. **Change the running script** (owner request, fourth layer). Let a viewer pick a different trusted script for the bot, and start or stop it. **Decision (owner):** the choices come from a fixed directory of sample scripts in the repository, so a viewer can only pick a script that is already committed, and arbitrary uploads are out until script isolation exists. Start and stop are absolutes: no pause, step or other debugging. The switch and each start and stop are recorded as events, and the old script's pending action becomes `unknown`. **Built:** a picker with Start and Stop in the Script panel, a fixed catalogue in `script-catalogue.mjs`, a serialized runner (`script-runner.mjs`) and a same-origin `POST /script`. A stopped bot stays logged in and idle with keepalives. Live check: stop, start, switch and refusal of an unknown name worked against the running bot with the right `viewer` events. A stop during a pending walk was not exercised live, because the walk loop refused its walk (`no-route-in-scene`, nothing sent) from where the character stood.
**Follow-up: recovery after manual takeover.** The owner wants a manual click to behave like another ordinary player click, without permanently blocking scripts; the walk loop should continue after interruption. In the pinned server, an accepted ordinary move click clears a pending interaction and replaces the waypoint queue, although delayed or invalid clicks can be refused. Preserve that distinction rather than assuming a forwarded click was accepted. The session's movement gate persists across scripts. If a sent walk is interrupted or cancelled, it stays `unknown`; subsequent walks return `action-unresolved` without sending a request. The interaction coordinator separately retains unknown interactions. Restarting a script currently resets neither, and a new position alone does not prove that an earlier action stopped. A subsequent walk now may supersede a human-interrupted walk after its write settles and the usual fresh position and scene checks pass; the old outcome stays unknown. This is not proof the server accepted either click. Timeouts, failed writes and unknown interactions still block follow-on actions; recovery for those cases remains open. Cover pending sends, late updates, human input, interactions and concurrent starts; do not silently clear the gate merely because a script stopped. Manual movement outside the original perception coverage can still prevent subsequent walks independently of this gate.

10. **Clearing and giving items** (owner request, investigation only). The owner wants to remove items from the character (the replicated cubes) and add items (an axe), from the monitor and, for debugging only, from sample scripts, never for live agents. **Conflict with a ground rule:** the project rules forbid item grants and direct game-state edits, the headless login refuses elevated permission, and the server must stay vanilla. Removing items is possible as an ordinary player (drop or destroy through the backpack options, which viewers can already do). Adding items is not, short of an owner decision to change that rule, or to use ordinary play (picking up, buying, making). **Update (owner):** a dev-flagged exception is wanted, with give and true destroy (not drop), usable from the monitor UI and from sample scripts only when a dev flag is passed at launch. Findings and the proposed design are in [decision 0016](../decisions/0016-debug-item-grants.md), which is now accepted: the rule is amended and the `runehive` dev account exists at staff level 3. **Destroy is dropped**; the cubes are better solved by a script that completes the random event (needs interface capability, M2). The give capability is implemented behind `--dev-grants`: a separate host-side dev login, monitor form and trusted-script `devGive` call. Each attempt marks the run as not clean evidence; a submitted command is not a verified item change. Live verification on the disposable `test` character: one `bronze_axe` request was submitted and a separate backpack slot change showed one Bronze axe; the run was marked not clean evidence. The login rights byte is capped at 2 by the pinned server even for staff level 3, so it cannot prove the needed grant privilege; the server enforces that privilege. The owner also requested setting levels and experience if available: the pinned server's `setstat` and `advancestat` commands affect only the issuing account, not another player. They cannot configure the ordinary bot through the separate dev account; no elevation of the bot, server modification or direct state edit is authorized by the item-grant exception.

## Decisions

Settled by the owner:

1. **Stopped runs:** keep the last run's events visible, marked stopped, until a new run starts.
2. **Takeover:** the bot keeps running as is while a viewer acts, and viewer logout is allowed.
3. **Narrow screens:** the code panel stacks under the game view.
4. **Host requirements:** once the spike succeeds, Chromium is no longer needed on the bot host (item 6A).
5. **Renderer:** the client runs in the viewer's browser (item 6A), with no screenshot fallback. Camera and tab input stay in that browser.
6. **Control:** the viewer's input is not gated; it drives the real character through the bot's session (item 9A).
7. **Native size:** a fixed absolute 765×503 size for the game view, with no scaling.
8. **Commands:** `runehive bot [--monitor] [--walk | --tree]` is accepted. `runehive monitor` stays the SQLite watcher.
9. **Security:** not a major concern for a developer tool. One CLI notice when the monitor starts that the character is open to anyone who can reach it. No UI banners or tokens. Document the rest (item 11).
10. **Control:** on whenever the monitor is on, with several viewers able to act at once and no lease.
11. **WebSocket path:** the monitor proxies the game's on-demand WebSocket and carries viewer input over WebSocket, using the `ws` dependency (item 6A).

## Done when

- Each item above has a recorded outcome, and the builds are listed in the M2 brief.
- The monitor documents match the behavior, and the tests cover the new contracts.
