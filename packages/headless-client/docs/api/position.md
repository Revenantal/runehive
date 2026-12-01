# `session.player.position()`

[API index](README.md)

`position(): PositionObservation` synchronously returns a defensive snapshot: `{ status: 'known', tile: { x, z, level } }`, `{ status: 'unknown' }`, or `{ status: 'stale' }`. A known tile is decoded from supported ordinary-player updates in the current connected session. Unknown means no supported position is available yet; stale means a previously known position was invalidated by loss of session continuity or a protocol error. Neither state should be replaced with a guessed tile.

```ts
const observation = player.position();
if (observation.status === 'known') console.log(observation.tile);
```

This read sends no packets and does not wait for a new update. It is the latest decoded observation, not a promise that the character is stationary, safe, or still at that tile when another action would execute. Walking, when the host grants it, is [`walkTo`](walk-to.md).
