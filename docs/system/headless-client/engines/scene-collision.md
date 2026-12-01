# Scene and collision engine

[Client blueprint](../README.md) · [Navigation](navigation.md)

**Status: proposed; dynamic reconstruction remains unproven.** The purpose is to provide collision information with explicit coverage and confidence—not to promise that static map archives describe the live world.

## Inputs and outputs

Acquire necessary client map terrain, location placements and referenced definitions from ordinary client interfaces; validate advertised checksums/version and record the source revision. These are trusted internal inputs, not agent-visible knowledge: the [discovered-map perception boundary](../../discovered-map.md) must prevent unexplored geometry, placements, paths and route-result side channels from leaking to agents or the website. Define and test how internal collision safety can operate under that restriction before exposing navigation. Convert supported terrain, wall edges, rotated footprints, levels and bridge/link rules into a collision representation. Missing or corrupt assets, unsupported shapes, missing definitions, unloaded neighboring regions and unknown dynamic changes must not silently become walkable.

Merge ordered live location additions, replacements, removals and relevant zone notifications with the static baseline only when their semantics and layer identities are known. Account for overlapping objects, footprints extending across region boundaries, temporary/timed changes, dynamic doors, floor transitions and conflicting observations. Provide navigation an immutable snapshot/ticket with coverage, level, revision and invalidation reasons; the exact structure is open.

```mermaid
flowchart LR
    A[Verified client assets] --> S[Static baseline]
    B[Ordered scene updates] --> R[Reconciler]
    S --> R
    R --> C[Collision snapshot + freshness]
    U[Missing update / reset / rebuild / disconnect] --> I[Invalidate affected confidence]
    I --> C
    C --> N[Navigation]
```

## Invalidation and recovery

Track continuity from before capture through use. A relevant change can invalidate an in-flight calculation or route; a full-zone refresh, scene rebuild, level change, unknown timed merge or protocol loss is not itself proof of the resulting live scene. Rebuild only when enough evidence is available to reconcile the affected coverage. Until then, return `stale`/`unknown`, never a guessed open tile. Define how zone resets relate to current dynamic overlays before claiming reconstruction.

[24](../../../research/headless-client/24-reconnect-and-scene.md) projected one observed stump replacement onto a static baseline and separately observed refreshes; it did **not** reconstruct a dynamic scene after refresh. [22](../../../research/headless-client/22-cross-region-navigation.md) demonstrated a straight cross-region control; it did not account for all surrounding-region footprints. These are design inputs, not production guarantees.

The in-progress formal session now retains a bounded, ordered journal of supported zone resets and location changes from the initial rebuild, with candidate player-update boundaries. The journal is internal; it contains neither player-update payloads nor a movement authorization. Missing initial context, unsupported timed changes or location animations, a level or player-zone change, overflow, malformed zone data or disconnect invalidates its current epoch. A later rebuild can start a new epoch while connected. A journal snapshot is only evidence of what was decoded: coverage, boundary semantics, revision and dynamic-scene reconciliation still require independent validation. The [controlled refresh comparison](../../../research/headless-client/32-refresh-after-tree.md) observed one location replacement after reconnect and matched it with the formal replay; it does not establish general scene correctness or that the earlier activity stopped.

An internal candidate builder replays captured changes over checksum-verified static assets and masks tiles potentially affected by unobserved neighboring zone anchors or bridge-level changes. It uses a maximum footprint derived from client collision definitions, rather than assuming unseen objects are small. The [asset follow-up](../../../research/headless-client/28-formal-asset-validation.md#collision-dimension-bound-follow-up-criterion) measured that bound for one client configuration. The candidate also excludes destinations outside the player's continuously observed 8-by-8 zone. This remains a conservative model and has synthetic tests; neither the candidate grid nor a source-derived bound proves current live collision or authorizes a walk. An internal movement-scene adapter can issue freshness tickets only through a separate verifier, which rejects every candidate by default, and separate current perception-coverage evidence. It masks tiles outside that coverage and invalidates a ticket when the perception evidence expires. There is no real perception provider yet; test-only accepting fixtures are not evidence of live safety. Masking alone does not establish that route outcomes, timing or other behavior cannot leak unseen client assets.

The [packet synchronization follow-up](../../../research/headless-client/34-scene-synchronization.md) also closes a local fragmentation gap: an incomplete incoming frame invalidates scene tickets and prevents capture, and an invalidated action remains unknown even if arrival is reported in the same update. This does not address bytes or world changes not yet observed.

The [one-tile walk experiment](../../../research/headless-client/33-fresh-account-walk.md) reached its destination, but its reset-plus-player-update heuristic is not a sufficient current-scene fence. In the pinned server's `World.processClientsOut()`, player updates precede zone updates in each tick; a player update can therefore be followed by still-in-flight zone changes from that same tick. An internal check now recognizes that narrow ordered refresh pattern, with synthetic tests, but is not used as a production verifier or proof of safety. The owner selected an explicitly [last-observed walking contract](../../../decisions/0011-latest-observed-walking.md); perception, actual revision, refresh semantics, side channels and safe follow-on remain to be validated before public walking.

## Tests and open decisions

Use synthetic seam walls/footprints, layered and overlapping changes, rotations, zone reset, rebuild, lost packets, timed changes and assets missing from a neighboring region. Assert that a stale ticket cannot authorize a new route. Then perform controlled live changes and compare against ordinary player observations; absence of movement alone does not prove collision. Decide asset retention, maximum supported coverage, source/version validation and a conservative treatment of unsupported overlays before navigation depends on this engine.
