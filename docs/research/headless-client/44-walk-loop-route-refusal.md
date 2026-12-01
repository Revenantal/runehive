# Walk-loop route refusal investigation

[Experiment index](README.md) · [Walking decision](../../decisions/0011-latest-observed-walking.md) · [Monitor revision plan](../../plans/headless-monitor-revision.md)

## Observation

In the existing shared-server session on 2026-12-01, the Character Monitor showed `walk-loop.mjs` active with debugging enabled. The ordinary test character was observed at `(2967, 3378, 0)`. The script repeatedly requested a two-tile walk north and a return to that origin. Both requests returned `unknown / no-route-in-scene / requestSent: false`; the script continued alternating approximately every two seconds. No walk packet was sent for those requests.

Earlier in the same session, at `(2965, 3378, 0)`, the same script had already received the same refusals. A viewer movement click was then forwarded and position observations moved east to `(2967, 3378, 0)`; the loop was restarted by a viewer, after which the refusals continued. The forwarded click and observed positions are separate events, not proof of an individual causal relationship. Prior monitor work also documented `no-route-in-scene` at this general stage before the debugger was built; this session alone cannot establish whether debugging affects the route result.

## Interpretation and uncertainty

For the return request, the observed position equalled the target. `MovementController` calls `findRoute` before checking for an empty route, and `findRoute` returns `null` for a same-tile request only when that tile is marked blocked in its supplied scene grid. Thus, in this observation, the route model considered the current tile unavailable; this is not evidence that the actual game tile was physically blocked.

A separate read of the current client cache, using the server-advertised asset checksums and the same static grid builder, marked both the current tile and the north target clear. Static cache data is not current dynamic collision or scene evidence. The live grid can also mark tiles unavailable through conservative zone/footprint coverage or observed scene changes. The existing monitor does not publish the live grid's reason for a blocked tile, so these possibilities remain unverified. The loaded definitions' maximum footprint was 16 tiles, which makes coverage near a player depend on refreshed neighboring zones, but it does not by itself prove a coverage miss.

## Subsequent session

After the monitor was restarted with `--dev --debug --walk-loop --dev-grants`, it observed the character in a different area and recorded repeated successful arrivals in both directions, with walk requests sent. This verifies that the loop and debugger can operate together in that session; it does not establish why the earlier area's route model marked the starting tile unavailable, or explain the change in position.

## Follow-up

Distinguish static and dynamic collision from unavailable coverage using narrowly scoped, host-only diagnostics or a synthetic reproduction; do not turn unobserved cells into walkable cells. Separately consider reporting an already-observed destination as completed before attempting a route: that would clarify the same-tile result but would not establish a safe route north or solve the failed outward walk. No server modification or direct game-state change was made.

## Live check: a viewer click during a walk

On 2026-12-01 a viewer click was forwarded while the walk loop's walk to `(3221, 3220)` was in flight (request sent at 21:27:24.850, click forwarded at 21:27:26.185). The monitor recorded that walk as `unknown / human-input-observed` with `requestSent: true`; the character was then observed moving to `(3222, 3222)` and `(3223, 3223)`, tiles the script had not requested. Two seconds later the loop sent a new walk, which was planned from the newly observed position and completed with `arrival-observed`, as did the following walk. The interrupted walk was never reported as completed.

This confirms the human-interruption rule for one walk. It does not show that the server accepted either click, and it does not cover interactions, which remain gated. A scene change during a walk (`observation-invalidated`) was also seen live, followed by a successful walk, before the click test.

## Cause of a later refusal: walking is limited to the character's own zone

After a restart on 2026-12-01 the loop refused every outward walk with `no-route-in-scene` (nothing sent) while its return request reported `already-observed-at-destination`. The character was at `(3221, 3222)` and the loop's far tile was `(3221, 3224)`. The map cache, built with the same static grid code, showed an open straight path between them, so the refusal was not a wall.

`buildCandidateScene` marks every tile outside the character's current 8×8 zone (`centerZone`) as blocked. A zone spans rows `z % 8` of 0 to 7, and `3222 % 8` is 6, so two tiles north falls in the next zone and no route exists in the model. Earlier walks between `z = 3220` and `3222` stayed inside one zone and worked. This is a deliberately conservative coverage limit, not a defect in the gate, and it is the likely reason the loop failed whenever the bot logged in near a zone's northern edge.

The sample walk loop now goes north unless that would leave the zone and south otherwise. This is a sample-level workaround; widening the trusted area to neighbouring zones needs its own scene-coverage work and is not part of it. The earlier same-tile refusal at `(2967, 3378)` is not explained by this, because both tiles there were in one zone.
