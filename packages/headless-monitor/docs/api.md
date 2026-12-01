# Headless monitor API contracts

Import `createHeadlessMonitor` from `@runehive/headless-monitor`. This is an experimental trusted-host API, not a script sandbox or authenticated service. Every string and observation passed to it may be sent to every connected viewer; the caller must exclude credentials, secrets and undiscovered geography.

## `createHeadlessMonitor()`

Creates an in-memory monitor with no characters. It does not listen, start a character, or connect to the game. The shared host owns its HTTP listener and supervised character tasks.

## `runCharacter({ id, label, script }, run)`

Registers a character immediately, publishes a snapshot, invokes the host callback with a scoped publisher, and automatically removes the character and publishes another snapshot when the callback settles, whether it succeeds or fails. The returned promise preserves the callback's value or error. The callback must span the **whole** character lifetime, including startup and cleanup; launching a detached task would make it disappear prematurely. The host must supervise task failures and actually stop its game session separately.

`id` is a non-secret, unique identifier of 1–100 ASCII letters, digits, underscores or hyphens. `label` is nonblank and at most 100 characters. `script.name` and `script.source` must be nonblank and at most 200 and 65,536 characters, respectively. The host supplies the source of the trusted script; it is displayed as text, not executed. Duplicate IDs, invalid values, a closed monitor, or more than eight concurrent characters are rejected. A stopped character's publisher rejects further updates, including after its ID is reused.

The callback must wrap each character started by this shared host. Independent processes and pre-existing launchers do not register themselves automatically. The monitor does not discover or control them.

## `handle(request, response)`

Node HTTP request listener for `GET /`, `GET /monitor.js`, `GET /monitor.css`, `GET /prism.js`, `GET /events`, and `GET /frame?id=<character-id>`. The locally served Prism script highlights JavaScript source as text; it does not execute it. The frame endpoint returns only the latest host-supplied PNG, or 404 if none is available. Other paths return 404 and other methods return 405. `/events` sends a complete initial snapshot followed by updates via Server-Sent Events. The page adds and removes characters and preserves the selected character when possible, without a reload; if it stops, the first remaining character is selected. At most 16 viewer streams are held. While a stream is backpressured, only its latest pending snapshot is retained. After `close`, requests return 503. The host owns the HTTP server, listener address and access controls.

## `snapshot()`

Returns a detached snapshot containing a version, the configured screenshot-attempt target `refreshIntervalMs`, and all currently registered character states, including script source, freshness and at most 100 events per character. The target is not a measurement of game FPS or actual delivered frames. Mutating it cannot change monitor state. A last-known tile is historical evidence, not a current position. Stopped characters are removed, not retained as history.

## Character publisher `setSession(status)`

Publishes `waiting`, `connecting`, `active`, `closed`, or `error`; invalid values throw `INVALID_MONITOR_SESSION`. `closed` and `error` invalidate a known position to `stale`, preserving its last observed tile. The host must report its actual lifecycle; this does not open or close a game session.

## Character publisher `setPosition(position)`

Publishes an explicitly supplied `unknown`, `stale`, or `known` observation. Known positions require integer x/z coordinates from 0 to 16,383 and a level from 0 to 3; invalid values throw `INVALID_MONITOR_POSITION`. A known position received after `closed` or `error` throws `MONITOR_SESSION_NOT_ACTIVE`. Input is copied. The host must pass ordinary-player observations and not infer current position from last-known data.

## Character publisher `setFrame(png)`

Publishes a detached, bounded PNG screenshot for this character. It requires a PNG signature, a 765×503 IHDR, an IEND terminator, and at most 4 MiB; other input throws `INVALID_MONITOR_FRAME`. This basic structural check is not a general PNG decoder or a guarantee about content: only a trusted host-side renderer may supply frames. The monitor browser receives the image, not raw game packets or asset files. The last frame is removed when the session closes, fails, or its supervised task ends. Updates after closed/error throw `MONITOR_SESSION_NOT_ACTIVE`.

## Character publisher `setRendererUnavailable()`

Clears the current frame and publishes the unavailable state. The host must call this when renderer output or its packet feed is no longer trustworthy. A later valid frame can mark the renderer available again unless the session has closed.

## Character publisher `setStep(text)`

Publishes the script's current step in the snapshot (`script.step`). The page does not display it; it remains for hosts and later event mapping. Text must be nonblank and no more than 500 characters or it throws `INVALID_MONITOR_TEXT`. It is displayed literally and never executed.

## Character publisher `record(text, level?)`

Adds one host-sanitized timeline event. The optional explicit level is `info` (the default), `success`, `warning`, or `error`; invalid values throw `INVALID_MONITOR_EVENT_LEVEL`. The host assigns levels and the monitor does not infer outcomes from event text. The same text limits as `setStep` apply; older events beyond the most recent 100 are discarded. Sequence numbers order monitor updates, not game ticks or proof of action outcomes.

## `close()`

Ends connected viewer streams and refuses subsequent HTTP requests. It does **not** stop the HTTP server, log out, close a game session, stop a script, or confirm any game action. The host remains responsible for those lifecycles. Active character publishers reject further writes after closure.
