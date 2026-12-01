# `session.prepareWalking(signal)`

[API index](README.md)

`prepareWalking(signal: AbortSignal): Promise<{ status: 'ready' | 'unavailable' }>` is host-only. It loads and integrity-checks the static assets for the region containing the current observed position, using the `source` the host granted when opening the session. It returns `unavailable` when walking was not granted, no position is known yet, the assets fail validation, or the signal aborts. It never throws details. Call it after a first position is observed and again after the character enters another region.

Loaded assets describe the original map; they are not proof of the current scene. See [`walkTo`](walk-to.md).
