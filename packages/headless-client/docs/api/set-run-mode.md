# `player.setRunMode(mode, signal)`

[API index](README.md)

Requests the persistent `'walk'` or `'run'` setting by pressing the ordinary controls interface's own button, then waits for the server to report the new setting through [`runMode()`](run-mode.md). Present only when the host grants `dialogue`. It resolves to `{ status, reason, requestSent, runMode }`.

```js
const outcome = await player.setRunMode('run', signal);
if (outcome.status !== 'completed') return { status: 'warning', message: outcome.reason };
```

Refused before anything is sent (`requestSent: false`), `status: 'unknown'`:

- `invalid-mode`, `cancelled`, or `action-in-progress` / `action-unresolved` / `movement-unresolved`: another bot action or an unresolved walk exists. The server's button also clears the character's pending action, so call this between actions, never during a healthy one.
- `run-mode-unavailable`: no valid server report of the current setting yet.
- `controls-unavailable`: the server has not assigned the controls interface to a side tab.
- `dialogue-open` or `interface-open`: a page, main interface or side interface is open (or unobserved) and the button would close it.
- `energy-unavailable` or `insufficient-energy`: enabling run needs a known displayed energy of at least 1%; walking can always be requested.
- `already-set`: reported as `unknown` with `requestSent: false` when the setting already matches; nothing is sent and nothing is left unresolved.
- `dialogue-unavailable`: interface state has not been observed yet.

After sending, `completed` with `run-mode-observed` means the setting changed after the request, which is evidence and not proof the request caused it. `unknown` means no change was observed before the deadline, a person acted, or the session was lost; the request stays unresolved and further bot actions are blocked, so it is never retried automatically. A server refusal looks the same as a lost request, because the server sends nothing back when it declines, so both stay unresolved until recovery. The button identifiers are specific to the pinned revision.

The [`helpers.running.enableAt(threshold)`](script-helpers.md) helper wraps this: it enables running once at or above a whole-percent energy, never turns it off, and leaves the server to switch to walking at depletion.
