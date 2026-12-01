# `session.player.interact(location, option, signal)`

[API index](README.md)

`interact(location: NearbyLocation, option: number, signal: AbortSignal): Promise<InteractionOutcome>` requests one numbered option of a location returned by [`nearbyLocations`](nearby-locations.md). It re-checks that the same location (id and tile) and option are still observed, plans a route to a tile beside it, sends the route as an operation-click walk plus the option in one write, and then collects evidence until the signal ends.

```ts
const outcome = await player.interact(tree, option.number, AbortSignal.timeout(60000));
// { status, reason, requestSent, evidence: [...] }
```

- `evidence` items are `message` (server text), `experience` (`skill`, `before`, `after`), `inventory` (`component`, `slot`, `before`, `after`) and `location-changed` (target `tile`, `before` id, `after` id or `null`). Each change is reported only when its earlier state was observed.
- `completed` (`outcome-observed`) requires the target to change, or both a backpack gain and an experience gain after the request. Anything else is `unknown`: `deadline-or-cancellation`, `evidence-lost`, `session-lost` or `request-outcome-unknown`. These are not proof of failure or cancellation; the activity may still be running.
- `requestSent: false` refusals are `action-unresolved`, `cancelled-before-request`, `location-or-option-unavailable`, `scene-or-position-unavailable`, `unsupported-level`, `no-route-in-scene`, `route-exceeds-packet-limit` and `state-changed-before-request`.

One interaction runs at a time. While one is active or `unknown`, `walkTo` and further `interact` calls report `action-unresolved` unsent; a walk that is active or unknown does the same to `interact`. Restart the session to resume.
