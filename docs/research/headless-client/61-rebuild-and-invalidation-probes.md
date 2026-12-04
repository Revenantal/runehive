# Rebuild and movement invalidation probes

[Experiment index](README.md) · [Navigation engine](../../system/headless-client/engines/navigation.md)

**Date:** 2026-12-04. Ordinary-player character `adrian`; dev/debug/grants were enabled but no grant was sent. The remote world revision was not independently established. Temporary instrumentation and scripts were removed after use.

## Rebuild probe

A bounded journey from (3228, 3213, level 0) toward (3224, 3258, level 0) stopped `unknown/no-progress-detected`, with the last displayed position (3226, 3225, level 0). It issued multiple sent walks, many ending `observation-invalidated`, and one `handed-off-near-destination`. The only recorded `REBUILD_NORMAL` was at initial login, so this run **does not verify a build-area rebuild during travel**. The bot was stopped with a closed logout; a final interrupted walk remained in the recovery marker. The owner authorized its acknowledgment without resolving the walk.

## Invalidation probe

A separate 25-second bounded run toward the same target began at (3225, 3227, level 0), issued six sent walks reported as `observation-invalidated`, and ended `cancelled/cancelled-after-settled-action`; the monitor displayed (3228, 3220, level 0). During the entire connected session, temporary freshness instrumentation counted 84 `UPDATE_ZONE_FULL_FOLLOWS`, one incomplete-frame invalidation, and 90 explicit invalidation calls. Of the explicit calls, 84 came from journal changes at `SessionObservations.receive` and six from its active-zone-window change path; the counts include login and are not a per-walk attribution. Logout was not confirmed and an interrupted walk remained pending.

## Interpretation and limits

Full-zone resets and active-window shifts are potential sources of the observed interruption churn, but packet counts alone do not establish which event invalidated each walk or whether any reset can safely be ignored. The journey made no verified arrival at the target. The result does not prove a route is blocked, that replay is safe, or that a rebuild occurred. A fresh session needs recovery acknowledgment and cannot turn the previous unknown walk or logout into a success.
