# Zone-transition continuity for journeys

[Experiment index](README.md) · [Scene synchronization](34-scene-synchronization.md) · [Navigation engine](../../system/headless-client/engines/navigation.md)

## Current implementation

This is an incremental investigation, not a general cross-zone guarantee. Candidate scenes can include refreshed neighboring zones, but the independently ticketed local-perception mask still limits the movement scene. The journal records an adjacent same-level zone shift, invalidates previously issued scene tickets, and requires newly entered zones to reset and a later player-update boundary before its refresh verifier accepts the new window. Larger jumps, level changes and lost continuity still invalidate the journal. Individual walks stay inside one zone, except for one adjacent crossing step, and the journey planner segments routes at boundaries. Synthetic tests and one live crossing cover these rules; a missing route in this model is unknown, not evidence of a world wall.

## Source observations, not live proof

In the pinned upstream source, `BuildArea.rebuildZones()` selects an up-to-7×7 set of zones around the player, clipped to the 104×104 build area. `NetworkPlayer.updateZones()` removes zones no longer active from its loaded set, sends a full-follow reset for newly active zones, sends current partial changes, then marks them loaded. A later player-info update orders earlier zone output but is not a fence against subsequent updates ([34](34-scene-synchronization.md)). The remote world's exact revision has not been independently established. These source observations do not by themselves authorize a live move, prove complete packet handling or make archive terrain discoverable.

## Live observation: one crossing

On 2026-12-03, the ordinary-player `adrian` account used the existing remote world with the service's dev/debug/grants configuration; no grant was sent. A first probe reached `(3223, 3221, level 0)` from `(3222, 3221, level 0)`, but the external test harness misread the monitor's event-stream format and stopped the script before the crossing. The approach reported `completed` / `arrival-observed`, logout closed, and no recovery marker remained. No uncertain action was replayed.

After fixing the harness, a new session observed the character at `(3223, 3221, level 0)`. The fixed `navigation/zone-probe.mjs` sample sent one bounded walk to `(3224, 3221, level 0)`, across the x-axis zone boundary. The monitor reported `completed`, `arrival-observed`, and `requestSent: true`; the sample returned `Zone crossing arrived`. The journey runner's final result required a fresh post-action scene and observed destination. The bot was then stopped and logout reported `closed`.

This is evidence for one short crossing and subsequent scene refresh, not for general crossing reliability, doors, another level, region seams, unexpected disconnects or town-to-town navigation. The dev-grant-enabled configuration is not clean production evidence.

## Required safety work

1. Model the active zone window explicitly and preserve ordered observations for retained zones. When a zone leaves and later re-enters the active window, require its new full reset and following update boundary before using its state; never reuse old state as current. Fail closed on missing resets, unsupported packets, level changes, malformed histories and bounded-history overflow.
2. Compute coverage from the active, refreshed window and the existing neighboring-footprint and bridge masks, then intersect it with the independently ticketed local-perception coverage. Never expose off-screen archive data. Avoid treating all 49 historical reset events as current coverage, and account for build-area clipping instead of assuming exactly 49 zones always exist.
3. Specify and test the order in which a position update, journal window shift, freshness invalidation and movement completion are evaluated. Arrival observed at the destination is evidence, but a scene invalidation or uncertain write must not be silently converted into a completed walk or permit a follow-on action. Do not replay an uncertain request.
4. Cover window shifts in every direction, partial refreshes, leave/re-enter, dynamic changes, fragmented packets, build-area rebuild, zone and region seams, stale tickets, cancellation and disconnect with synthetic tests. Then run a bounded ordinary-player live observation with the monitor and stop the bot afterward. One successful crossing is not proof of general multi-zone or town-to-town navigation.

This is not a claim that the current coverage or scene assumptions have been verified for every remote server behavior. Cross-region execution remains separate work. Persistent discovered-map storage, strategic exploration and route memory belong to the future agent layer, not this navigation-engine milestone; see the scope clarification in [decision 0029](../../decisions/0029-navigation-engine-plans-transitions.md).

## Later change

The one-zone limit on each walk and the journey's splitting at zone boundaries were removed in [decision 0032](../../decisions/0032-rolling-walks-and-diagonal-steps.md). Zone crossings mid-walk now interrupt and supersede instead.
