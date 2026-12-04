# Rebuild and movement invalidation probes

[Experiment index](README.md) · [Navigation engine](../../system/headless-client/engines/navigation.md)

**Date:** 2026-12-04. Ordinary-player character `adrian`; dev/debug/grants were enabled but no grant was sent. The remote world revision was not independently established. Temporary instrumentation and scripts were removed after use.

## Rebuild probe

A bounded journey from (3228, 3213, level 0) toward (3224, 3258, level 0) stopped `unknown/no-progress-detected`, with the last displayed position (3226, 3225, level 0). It issued multiple sent walks, many ending `observation-invalidated`, and one `handed-off-near-destination`. The only recorded `REBUILD_NORMAL` was at initial login, so this run **does not verify a build-area rebuild during travel**. The bot was stopped with a closed logout; a final interrupted walk remained in the recovery marker. The owner authorized its acknowledgment without resolving the walk.

A second bounded journey began at (3224, 3258, level 0) toward (3224, 3278). It crossed into another 64-tile region, refreshed walking assets and observed arrival at an intermediate tile (3221, 3276), but the overall journey ended `unknown/no-route-in-observed-scene`. The only recorded `REBUILD_NORMAL` again occurred at login. Logout was reported closed. Neither intermediate arrival nor asset refresh establishes a travel-time build-area rebuild. A third fresh session started at (3221, 3276) toward (3221, 3294); it observed arrival at the intermediate tile (3213, 3286) after an interruption but returned `unknown/no-route-in-observed-scene` for the overall journey. Its only recorded rebuild was also at login, and logout was reported closed. Because these probes used separate sessions, their distances cannot be combined to establish a rebuild in one session.

## Invalidation probe

A separate 25-second bounded run toward the same target began at (3225, 3227, level 0), issued six sent walks reported as `observation-invalidated`, and ended `cancelled/cancelled-after-settled-action`; the monitor displayed (3228, 3220, level 0). During the entire connected session, temporary freshness instrumentation counted 84 `UPDATE_ZONE_FULL_FOLLOWS`, one incomplete-frame invalidation, and 90 explicit invalidation calls. Of the explicit calls, 84 came from journal changes at `SessionObservations.receive` and six from its active-zone-window change path; the counts include login and are not a per-walk attribution. Logout was not confirmed and an interrupted walk remained pending.

## Ordered follow-up

After the owner-authorized acknowledgment, another bounded run started at (3224, 3232, level 0) toward (3224, 3258, level 0). Two captured in-flight invalidations directly followed `PLAYER_INFO` active-zone changes: one at (3224, 3240), the other at (3223, 3250). Zone resets followed the corresponding shifts. Other walks in this run handed off near their destinations. The run ended `cancelled/cancelled-after-settled-action`; the monitor later displayed (3220, 3256), and logout was not confirmed. This captures two specific orderings, not a complete causal classification of all invalidations or proof that the prior requests stopped.

## Travel-time build-area rebuild

A later 35-second bounded journey started at (3222, 3248, level 0) toward (3228, 3213). Instrumentation recorded the login `REBUILD_NORMAL` with unknown position, then a second `REBUILD_NORMAL` during the journey while the most recently observed position was (3226, 3216, level 0). Several walks before and after it were interrupted or handed off with unknown individual outcomes. A later walk reached (3226, 3214), an observed Door interaction completed after its target changed, and a final sent walk reported arrival at (3228, 3213); the overall journey reported `completed/arrival-observed`. Logout was reported closed. The packet and final arrival establish one travel-time rebuild followed by successful replanning, not completion of the earlier interrupted walks or general rebuild reliability.

## Cancellation after an interrupted walk

A bounded cancellation probe started at (3213, 3286, level 0), requested navigation toward (3213, 3278), and timed out after approximately 1.2 seconds. The sent walk ended `unknown/observation-invalidated`; the journey returned `unknown/interrupted-walk-unresolved`. The monitor displayed (3213, 3284) afterward. Logout was not confirmed and the recovery marker retained an interrupted walk. This demonstrates the returned uncertainty in one live case, not that the server stopped movement at the displayed tile.

## Local waypoint regression

After owner-authorized acknowledgment of the interrupted cancellation probe, a fresh session started at (3213, 3278, level 0). A bounded three-waypoint local round trip completed its first waypoint with observed arrival. The next waypoint ended `unknown/no-route-in-observed-scene` after an interrupted walk and a later walk with observed arrival at (3215, 3280); the third waypoint was not attempted. The bot stopped with a closed logout. This is not a successful round trip or proof of a world blocker.

## Repeated local movement

A separate bounded test alternated four times between (3215, 3280) and (3213, 3278), level 0. All four journeys reported `completed/arrival-observed` and the final displayed position was (3215, 3280). Both westbound walk requests were invalidated after sending; each corresponding journey later observed its destination, and each eastbound leg sent a later walk with observed arrival. Thus the destination observations are positive evidence, but the invalidated individual walk outcomes remain unknown rather than retrospectively completed. Logout was reported closed. This is a small local regression, not general route reliability. After tightening diagnostics and planning against the actual perception mask, another session observed arrival on both legs of the same short return trip. Its subsequent nearby no-route probe again returned `not-walkable-or-masked`, with zero observed openable or attributable doors; no movement request was recorded for that probe, and logout was reported closed.

## No-route diagnostic follow-up

A fresh session at (3215, 3280, level 0) retried the nearby waypoint (3216, 3281). No movement request was recorded; the journey returned `unknown/no-route-in-observed-scene`. Its observed-only progress summary classified the target as `not-walkable-or-masked` and counted zero nearby openable doors. This explains the planner's immediate refusal but does not distinguish an actual obstruction from a coverage mask or prove an alternative route is impossible. Logout was reported closed.

## Interpretation and limits

Full-zone resets and active-window shifts are potential sources of the observed interruption churn, but packet counts alone do not establish which event invalidated each walk or whether any reset can safely be ignored. The journey made no verified arrival at the target. The result does not prove a route is blocked, that replay is safe, or that a rebuild occurred. A fresh session needs recovery acknowledgment and cannot turn the previous unknown walk or logout into a success.
