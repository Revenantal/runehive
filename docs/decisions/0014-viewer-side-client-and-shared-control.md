# 0014. The monitor runs the game client in each viewer's browser and lets viewers act

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The Character Monitor first screenshotted a host-side Chromium, which capped the frame rate, needed Chromium on the bot host and made every viewer share one camera. It was also read-only. The owner wants a developer tool in which anyone watching can take over the character to test how a script reacts. See the [monitor revision plan](../plans/headless-monitor-revision.md) and [research 40](../research/headless-client/40-viewer-side-client-spike.md) and [41](../research/headless-client/41-viewer-control-live-test.md).

## Decision

- **Viewer-side client.** Each viewer's browser runs the pinned, hash-verified graphical client against a bounded, rekeyed replay of the one ordinary-player session. Cameras and tabs are local. Assets come through an asset-only WebSocket proxy. The host Chromium renderer is removed.
- **Shared control, no lease.** The monitor's `/control` WebSocket takes each viewer client's outgoing bytes in order. The host decodes them with that viewer's own zero-seed cipher, keeps only an allow-list of intent packets (walking, locations, NPCs, objects, players, held items, backpack and interface buttons, dialogue, public chat, closing a window), checks their structure, and re-encodes them with the session's own cipher in one synchronous write. Console, report, social, appearance and client housekeeping packets are dropped. Input is forwarded only after the viewer's client has consumed the whole replay, at most 20 packets a second per viewer, and only from the monitor's own origin.
- **Evidence integrity.** Human input while a bot walk or interaction is pending makes its outcome `unknown` with reason `human-input-observed`, and blocks follow-on actions. A person's effects can never confirm the bot's action. Every forwarded batch is a `human-input` event naming the viewer and packet kinds, never packet contents. A run with human input is not clean evidence of bot behavior.
- **Exposure.** Control is on whenever the monitor is. Anyone who can reach the port can view and control the character and see the account name, chat, position and script. The CLI prints one notice at start and the documents say so. There is no authentication or HTTPS; HTTPS alone would not add authentication.

## Consequences

The monitor is no longer read-only, and its tests and documents changed. A viewer can log the character out or drop items; that is accepted for a disposable account. The replay is the full history since login with a fixed cap, so a long session eventually loses late viewers; reviewing this is a later slice. Because the viewer's client drains five packets per cycle, a late viewer catches up slowly and cannot act until it has. The dependency is recorded in [0015](0015-websocket-dependency.md). A person using the ordinary protocol needs no server change, but takeover is a debugging action outside the agent loop.
