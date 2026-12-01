---
title: "Revise the headless Character Monitor"
status: in-design
milestone: M2
system: [headless-client-modules]
---
# Revise the headless Character Monitor

[Roadmap](../roadmap.md)

<!-- status:start -->
- **Status:** In design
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

**Today.** `script.source` comes from the file named by `sourceUrl` (`observe-position.mjs`, `walk-nearby.mjs` or `interact-tree.mjs`), highlighted with local Prism. The step is free text set by the script through `reporter.setStep`.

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

### 6. About 30 FPS

**Measured** (one idle character, PNG unless noted):

| Method | Delivered per second | Average size |
|---|---|---|
| Current: `Page.captureScreenshot` in a loop, PNG | 10 | 232 KB |
| Same, JPEG quality 80 | 13.5 | 72 KB |
| `Page.startScreencast`, PNG | 48 frames, 37 distinct | 270 KB |
| `Page.startScreencast`, JPEG 80 | 49 frames | 73 KB |

The client itself draws roughly 37 distinct frames per second even when the bot is idle, because animations run. The page's `requestAnimationFrame` ran at about 60 Hz.

**Conclusions and concerns.**
- 30 FPS is **not reachable** with polling screenshots (about 10 per second at best). It is reachable with the CDP screencast, which pushes frames.
- The browser currently re-requests `/frame` once a second through `img.src`. 30 requests per second would be wasteful. It needs a push channel: `multipart/x-mixed-replace` (works in an `<img>` with no dependency), SSE with base64 (about 33% larger), or WebSocket (Node 24 has no built-in server, so it would need a dependency).
- **Bandwidth** at 30 FPS: PNG about 8 MB/s (65 Mbit/s) per viewer, JPEG about 2.2 MB/s (18 Mbit/s). The owner reaches the monitor through a forwarded port, so PNG will not fit on a slow link. Drop frames for a slow viewer (latest wins), skip identical frames, and consider an adaptive quality.
- **CPU.** One idle renderer used about 39% of a core, plus about 17% for the GPU and browser processes. The code allows 8 characters, each with its own Chromium. Render only while a viewer has that character selected, and pause the screencast otherwise (hold the acknowledgment).
- The monitor's frame check accepts only PNG with a 765×503 header. JPEG frames need a different check and a different content type.
- Existing finding: stopped Chromium processes remain `<defunct>` on this host because PID 1 does not reap children (about five seen). A busier renderer lifecycle will make that worse.
- Two numbers must not be confused: frames delivered to the browser and the game's own frame rate.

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

### 7. Camera movement

**Tested.** Focusing the renderer's canvas and sending the arrow keys through the Chrome DevTools Protocol rotated and tilted the camera. Releasing the keys stopped it. The arrow keys in the other direction restored the view.

**Findings.**
- The camera is client-local. The real client also sends `EVENT_CAMERA_POSITION` to the server while the camera moves, but the mirror socket drops that write, and the headless bot never sends one. Camera control cannot reach the server or the bot.
- Held keys need a release on every path: viewer blur, disconnect, a timeout, tab switch. Otherwise the camera spins until the renderer restarts.
- The renderer is **shared state**. Every viewer of a character sees one camera, and a viewer who changes it changes it for the others. Decide whether that is acceptable or whether control is limited to one viewer at a time.
- The screencast and the 1 s polling are no help here: for the view to feel responsive, input and frames must use the same fast channel (item 6).

### 8. Selecting tabs (stats, inventory)

**Tested.** A click on the stats icon showed the stats tab in the renderer. A click on the backpack icon returned to it. Both are client-local. Moving the pointer outside the canvas cleared the hover text.

**Concerns.**
- Tab **content** comes from the server. A control that depends on the server (for example the skill guide or a quest entry) sends a packet that the mirror drops, so it will not respond. Only client-local views work.
- **Without takeover, a click in the game view or the minimap can mislead.** (With 9A the click is real and the prediction matches the server.) The client calls `tryMove` locally and moves the character on screen. An idle server never corrects it, so the monitor would show a character in the wrong place. This is the main safety issue for any input.
- Clicking an inventory item can set a local "use" state with a highlight that persists. Right-click menus open locally and their entries do nothing.

**Recommendation.** If built, forward only: arrow keys, pointer movement (for hover), and left-clicks inside the **tab strip**, with an explicit allow-list by region. Never the game view, the minimap or the chat area. Consider allowing tab-panel clicks only after the owner agrees on the stale-selection risk.

### 9. Input channel design (items 7 and 8)

**Superseded by 6A and 9A.** Input stays in the viewer's browser. Camera and tab clicks need no host involvement. Game actions follow 9A. The concerns below belonged to the screenshot design.

This breaks the current contract. Today the monitor serves only `GET`, the API document says there is "never a character action endpoint", and a test asserts it. An input path is a write endpoint on an unauthenticated server.

**Concerns.**
- Cross-site requests: any web page the owner visits could post input to the loopback port. It needs an `Origin` check and, on shared access, a token.
- Rate limits, a maximum event size, and a strict schema (key name, region, button), applied on the host. The browser is not trusted.
- Input is injected through the Chrome DevTools Protocol, which has full control of the page. The host must forward only validated events, never raw protocol messages.
- This deserves its own decision record (like 0012 and 0013) that states the "read-only" claim now means "cannot alter the game".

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

## Suggested order

1. Native-size CSS and the hover fix (item 1). The hover fix disappears if item 6A is chosen.
2. Event schema, injected clock, incremental protocol and the retained last run (prerequisites for items 3 and 5).
3. Events table and filters (item 5), overlay bar (item 2), code panel without the step (item 3).
4. Renderer change (item 6A). The one-viewer spike is done; the game web port path must be decided first.
5. Live takeover (9A) after the viewer-side client works. Camera and tab clicks come free with 6A.
6. Security documentation (item 11), and the `runehive bot` command (item 10), either at any point.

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

- Each item above has a recorded outcome, and the builds are listed in the M2 brief (or this plan is closed as superseded).
- The monitor documents match the behavior, and the tests cover the new contracts.
