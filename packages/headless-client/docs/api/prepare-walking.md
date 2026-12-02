# `session.prepareWalking(signal)`

[API index](README.md)

`prepareWalking(signal: AbortSignal): Promise<{ status: 'ready' | 'unavailable' }>` is host-only. It loads and integrity-checks the static assets for the region containing the current observed position, using the `source` the host granted when opening the session. It returns `unavailable` when walking was not granted, no position is known yet, the assets fail validation, or the signal aborts. It never throws details. Call it after a first position is observed and again after the character enters another region.

Loaded assets describe the original map; they are not proof of the current scene. See [`walkTo`](walk-to.md).

A failed refresh keeps the previously validated assets rather than discarding them; they are replaced only by a complete, validated load. `session.walkingAssetsStale()` is host-only and returns true when walking was prepared but the observed position is now in a different 64-tile region than the loaded assets, so the host knows when to call `prepareWalking` again. The service's bots do this automatically while running. This has only server-free coverage; a live region crossing has not been observed.
