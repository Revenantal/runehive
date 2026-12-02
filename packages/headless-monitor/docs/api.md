# Headless monitor API contracts

Import `createHeadlessMonitor` from `@runehive/headless-monitor`. This is an experimental trusted-host API, not a script sandbox or authenticated service. Every string and observation passed to it may be sent to every connected viewer; the caller must exclude passwords and other secrets, except that the formal launcher intentionally displays the account name even if it matches the password. Treat monitor access as access to that password in this case; do not pass undiscovered geography.

## `createHeadlessMonitor({ now })`

Creates an in-memory monitor with no characters. The required `now` function supplies nonnegative finite millisecond timestamps; the host owns the clock. It does not listen, start a character, or connect to the game. The shared host owns its HTTP listener and supervised character tasks.

## `runCharacter({ id, label, script, scriptChoices? }, run)`

Registers a character immediately, publishes a snapshot, invokes the host callback with a scoped publisher, and retains its last run, marked stopped, when the callback settles, whether it succeeds or fails. The returned promise preserves the callback's value or error. The callback must span the **whole** character lifetime, including startup and cleanup; launching a detached task would make it disappear prematurely. The host must supervise task failures and actually stop its game session separately.

`scriptChoices` optionally lists up to 32 script names (each nonblank, at most 200 characters) that the page offers in its picker as `script.choices`. The monitor package only displays them; the host decides what choosing one does.

`id` is a non-secret, unique identifier of 1–100 ASCII letters, digits, underscores or hyphens. `label` is nonblank and at most 100 characters. `script.name` and `script.source` must be nonblank and at most 200 and 65,536 characters, respectively. The host supplies the source of the trusted script; it is displayed as text, not executed. Duplicate IDs, invalid values, a closed monitor, or more than eight concurrent characters are rejected. A stopped character's publisher rejects further updates, including after its ID is reused.

The callback must wrap each character started by this shared host. Independent processes and pre-existing launchers do not register themselves automatically. The monitor does not discover or control them.

## `handle(request, response)`

Node HTTP request listener for `GET /`, `GET /monitor.js`, `GET /monitor.css`, `GET /prism.js`, `GET /events`. The locally served Prism script highlights JavaScript source as text; it does not execute it. Other paths return 404 and other methods return 405. `/events` sends state and incremental event messages via Server-Sent Events. The initial state includes script source; later states refer to its hash. Each new connection receives all currently retained events, rather than resuming with an SSE event ID. The page deduplicates by per-run sequence on reconnection. A backpressured stream is resynchronized from bounded retained state after drain; events evicted meanwhile cannot be recovered. At most 16 viewer streams are held. The page preserves the selected run when possible. After `close`, requests return 503. The host owns the HTTP server, listener address and access controls.

## `snapshot()`

Returns a detached snapshot containing a version, active and retained stopped character states, including script source, freshness and at most 2,000 events per run. Mutating it cannot change monitor state. A last-known tile is historical evidence, not a current position. The most recent stopped run per character is retained until replaced, up to eight stopped runs total; oldest stopped runs are evicted first. Retention is in memory only.

## Character publisher `setSession(status)`

Publishes `waiting`, `connecting`, `active`, `closed`, or `error`; invalid values throw `INVALID_MONITOR_SESSION`. `closed` and `error` invalidate a known position to `stale`, preserving its last observed tile. The host must report its actual lifecycle; this does not open or close a game session.

## Character publisher `setPosition(position)`

Publishes an explicitly supplied `unknown`, `stale`, or `known` observation. Known positions require integer x/z coordinates from 0 to 16,383 and a level from 0 to 3; invalid values throw `INVALID_MONITOR_POSITION`. A known position received after `closed` or `error` throws `MONITOR_SESSION_NOT_ACTIVE`. Input is copied. The host must pass ordinary-player observations and not infer current position from last-known data.

## Character publisher `setViewerAvailable()` and `setRendererUnavailable()`

The host marks the viewer available after installing a complete replay source, or unavailable if the packet feed is no longer trustworthy. An available viewer is not proof that a browser has successfully rendered it. Availability cannot be restored after the session closes or fails. The HTTP host separately serves the browser-client resources and replay stream.

## Character publisher `setStep(text)`

Publishes the script's current step in the snapshot (`script.step`). The page does not display it as a current step; each update also produces a `script`/`step` event. Text must be nonblank and no more than 500 characters or it throws `INVALID_MONITOR_TEXT`. It is displayed literally and never executed.

## Character publisher `setScript(script | null)`

Shows the script now running, with its `name` and `source` (same limits as `runCharacter`), or `null` once it stops, when the name and source are empty and the page shows "No script running". The source is resent to viewers because its hash changes.

## Character publisher `event(input)` and `record(text, level?)`

`event` accepts a type (`session`, `position`, `movement`, `interaction`, `message`, `experience`, `inventory`, `script`, `renderer`, `human-input`, `world`, or `error`), a nonblank name of at most 500 characters, an optional `source` (`script`, `bot` or `viewer`; default `bot`), optional scalar details, and an optional level (`info`, `success`, `warning`, or `error`). Details contain at most 12 short identifier keys with string, finite number or boolean values; strings are limited to 500 characters. The host must sanitize all fields. `record` remains a compatibility shortcut for a `script` event whose name is the supplied text. Each event receives a per-run sequence and the injected monitor-clock time, not a game tick or independent verification of an outcome. Older events beyond 2,000 are discarded and counted.

The table shows local monitor time, newest first, up to 500 matching rows. The Filters drop-down has type and level checkboxes; text terms also filter the retained browser buffer; `-term` excludes matches. Position events are hidden initially. The event count reports matching and retained events and server-side evictions; a matching result beyond the 500-row display limit remains counted but is not shown.

## `close()`

Ends connected viewer streams and refuses subsequent HTTP requests. It does **not** stop the HTTP server, log out, close a game session, stop a script, or confirm any game action. The host remains responsible for those lifecycles. Active character publishers reject further writes after closure.

## Viewer control (host tool, not part of the package)

`tools/headless-monitor/viewer-control.mjs` adds a `/control` WebSocket (subprotocol `runehive-control`, same origin only) to the monitor's HTTP server. Binary messages carry one viewer client's outgoing bytes in order; a single text message `{"type":"ready"}` says the client has finished the replay. The host decodes the stream with a zero-seed cipher, drops housekeeping and non-intent packets, validates the rest, rate-limits each viewer and calls the writer set with `setForward` (the session's `sendHumanInput`). A framing error or invalid text message closes that viewer. Every outcome is a `human-input` event with bounded details (viewer, packet kinds, counts) and never packet contents. Without a writer every packet is dropped.

### Event source

`source` says who produced the event: `script` for a call the running script made (a walk or interaction request and its outcome, script steps), `viewer` for a person's input through the monitor, and `bot` for what the host itself observed or did (session lifecycle, and the server's messages, experience and backpack or worn-slot changes). **An observed change is never attributed to a cause.** If a viewer wields an item, the table shows a `viewer` `human-input` event naming the packet kind and, separately, a `bot` `inventory` event reporting the slot change; nothing says the first caused the second. Inventory events carry the numeric `component` the server reported. When the bot host has loaded the client's own verified configuration, they also carry `container` (`backpack-style` when the component's items carry their own options, `equipment-style` when the component has its own options such as Remove, else `other`; this describes the client's interface data and is not a game fact) and `beforeName` or `afterName` (the client's item names). If loading fails or has not finished, only ids are shown.

Not observed (also stated in a line under the events header): items on the ground (so a pickup appears only as a backpack slot gain and a drop only as a slot loss), other players, and the contents of interfaces and chat windows.
