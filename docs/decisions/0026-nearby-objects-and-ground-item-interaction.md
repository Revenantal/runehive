# 0026. List locations and ground items together and act on both with `interact`

- **Status:** accepted
- **Date:** 2026-12-03
- **Extends:** [0013](0013-bounded-location-interaction.md)

## Context

Scripts need to take dropped items. A dedicated ground-item method would add a second, narrow action beside `interact`. The owner asked for helper-level methods that behave alike: a nearby listing in which a tree and a dropped item are both entries with a tile and options, filterable by kind.

## Decision

- Add `nearbyObjects(filter?)`, which returns observed locations and ground item stacks within local perception, each with `kind` (`location` or `ground-item`), `tile`, `distance` and numbered `options`. `filter.kind` limits the answer. `sources` states which kinds were observed, so an unobserved kind is unknown, not empty. `nearbyLocations` stays.
- `interact(target, option, signal)` accepts either kind. For a ground item it re-checks the stack and the client-offered option, walks onto the tile, and sends the client's `OPOBJ` request (`Take` is the third option unless the item defines otherwise). It completes only when the item is seen entering the backpack; a vanished stack alone stays unknown.
- Ground options come from the client's own object definitions on the host, never from game knowledge supplied to agents. Recovery records the interaction under the category `ground-item`, with no target stored.

## Consequences and verification

One action covers static and dropped targets. Server-free tests cover the packet encoding, listing and filtering, refusals before sending, completion, and unknown outcomes. Live verification is separate.
