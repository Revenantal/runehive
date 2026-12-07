# `session.player.interact(target, option, signal)`

[API index](README.md)

`interact(target: InteractionTarget, option: number, signal: AbortSignal, policy?: { until: 'location-changed' }): Promise<InteractionOutcome>` requests one numbered option of a location returned by [`nearbyLocations`](nearby-locations.md), or of a location or ground item returned by [`nearbyObjects`](nearby-objects.md). It re-checks that the same location (id and tile) and option are still observed, plans a route to a tile beside it, sends the route as an operation-click walk plus the option in one write, and then collects evidence until the signal ends.

```ts
const outcome = await player.interact(tree, option.number, AbortSignal.timeout(60000));
// { status, reason, requestSent, evidence: [...] }
```

- `evidence` items are `message` (server text), `experience` (`skill`, `before`, `after`), `inventory` (`component`, `slot`, `before`, `after`) `location-changed` (target `tile`, `before` id, `after` id or `null`) and `level-changed` (`before` and `after` level of the character, seen after a ladder, stair or trapdoor). Each change is reported only when its earlier state was observed.
- By default, `completed` (`outcome-observed`) requires the target to change, the character's level to change, or both a backpack gain and an experience gain after the request. A location action may instead pass `{ until: 'location-changed' }` to remain active until its target changes, even if it already gains resources. This policy is not supported for ground items and does not establish general character-idle state. Anything else is `unknown`: `deadline-or-cancellation`, `evidence-lost`, `session-lost` or `request-outcome-unknown`. These are not proof of failure or cancellation; the activity may still be running.
- `requestSent: false` refusals are `action-unresolved`, `cancelled-before-request`, `location-or-option-unavailable`, `scene-or-position-unavailable`, `unsupported-level`, `no-route-in-scene`, `route-exceeds-packet-limit` and `state-changed-before-request`.

**Approach.** In the trusted active-script host, when the target cannot be reached in the observed scene (`no-route-in-scene`, nothing sent), `interact` first approaches through the navigation engine, doors included, then retries. For a ground item, it plans to the item tile or an observed free neighbour with a clear shared edge, rather than requiring the occupied item tile itself. If no route is found before the approach attempts any action, the original unsent `no-route-in-scene` result is returned. Other uncertain or refused approaches return `unknown` with a reason beginning `approach-` and `requestSent: false`: the item request was not sent, but approach actions may have been sent and may remain unresolved. Event scripts and the lower-level session call do not approach.

One interaction runs at a time. While one is active or `unknown`, `walkTo` and further `interact` calls report `action-unresolved` unsent; a walk that is active or unknown does the same to `interact`. Restart the session to resume.

**Ground items.** For an entry with `kind: 'ground-item'`, it re-checks that a stack of that item is still observed on that tile and that the option is offered by the client's definitions, walks onto the tile, and sends the option. `completed` (`outcome-observed`) requires the item to be seen entering the backpack; a vanished stack alone is not completion, since another player may have taken it. If the server answers "I can't reach that!" the outcome is `unknown` with reason `cannot-reach-reported` and `requestSent: true`; the server's refusal ends the interaction, so the next action may start. Its extra `requestSent: false` refusals are `ground-items-unavailable`, `item-or-option-unavailable`, `ground-item-unavailable` and `unsupported-scene-or-destination`.
