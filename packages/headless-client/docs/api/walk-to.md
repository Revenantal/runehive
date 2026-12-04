# `session.player.walkTo(destination, signal)`

[API index](README.md)

`walkTo(destination: Tile, signal: AbortSignal): Promise<WalkOutcome>` exists only when the host passed `{ walking: { source } }` to [`openHostSession`](open-host-session.md) and has called [`session.prepareWalking(signal)`](prepare-walking.md). It requests one short same-level walk inside the loaded region and reports observed evidence, never a guess.

```ts
const outcome = await player.walkTo({ x, z, level }, AbortSignal.timeout(20000));
// { status: 'completed' | 'unknown', reason: string, requestSent: boolean }
```

- `completed` (`arrival-observed`) means a later supported position observation equals `destination` exactly.
- `unknown` means no arrival was observed. It is not blockage, failure or cancellation. If `requestSent` is `true`, a request may have reached the server and the action stays unresolved: later movement and logout refuse until the session is replaced.
- `requestSent: false` means one of the recognized pre-send refusals: `walking-not-prepared`, `cancelled-before-request`, `scene-or-position-unavailable`, `unsupported-level`, `invalid-scene-origin`, `unsupported-scene-or-destination`, `no-route-in-scene`, `already-observed-at-destination`, `route-exceeds-packet-limit`, `state-changed-before-request` or `action-unresolved`. An unrecognized reason is reported as possibly sent.

A walk may cross zone boundaries within the observed scene, and the route may use diagonal steps (only where both neighbouring tiles and every surrounding wall edge are clear). A scene change mid-walk, such as entering a new zone, ends the walk as `unknown` (`observation-invalidated`); the host lets a fresh walk supersede it. A destination may carry an optional `handoffWithin` (1 to 8), used by navigation: the walk then ends `unknown` (`handed-off-near-destination`) once the character is that close to a destination more than twice that far away. The planner uses only a fixed local square (12 tiles) around the latest observed position and the current region's static assets, and it re-checks that the scene and position are unchanged just before sending. It cannot see changes still in flight, and the server's own collision stays authoritative; see [decision 0012](../../../../docs/decisions/0012-bounded-same-region-walking.md). `no-route-in-scene` says only that this conservative scene found no route. One walk runs at a time, and the destination must be reachable inside the same region.
