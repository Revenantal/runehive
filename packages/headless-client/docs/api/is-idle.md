# `session.player.isIdle()`

[API index](README.md)

Returns conservative activity evidence from the most recent complete ordinary `PLAYER_INFO` update:

```ts
const view = player.isIdle();
if (view.status === 'known' && !view.idle) {
  // A local movement step was reported in the last player update.
}
```

- `{ status: 'known', idle: false, evidence: 'movement-step' }`: the latest complete update reported the local player walking or running. This is evidence of movement **at that update**, not a guarantee the character is still moving when read.
- `{ status: 'unknown' }`: no qualifying local movement step was reported in the latest complete update, or no complete update has arrived. This does **not** mean the character is idle.
- `{ status: 'stale' }`: the session disconnected or player-update decoding lost continuity.

The current implementation **never reports `idle: true`**. The protocol observations supported so far do not prove that a stationary, unanimated character has no server-side action in progress. An explicit animation clear and a lack of new messages are not sufficient. `isIdle()` is observational only and must not be used to infer the completion, cancellation, or failure of a sent action. A later update may broaden this contract only when there is evidence for doing so.
