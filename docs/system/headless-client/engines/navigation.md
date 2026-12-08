# Navigation engine

[Client blueprint](../README.md) · [Scene and collision](scene-collision.md) · [Action coordinator](action-coordinator.md)

**Status: experimental implementation; broader design proposed.** Navigation converts a supplied destination or observed target into bounded ordinary-player actions, using current evidence. It does not decide the character's goals or teleport. A script expresses intent; it should not manage packet waypoints.

## Owner expectations (2026-12-03)

Navigation should behave like point-and-click in the ordinary client, with the in-betweens handled for the agent:

- An agent names a destination tile (or an observed target such as an item) and calls one `navigateTo`. It should not manage doors, ladders or waypoints.
- If a closed door is in the way, the engine plans through it: it detours to the door, opens it as an ordinary interaction, then resumes the same navigation. Ladders, stairs and trapdoors are treated the same way, including going up or down a level when that is the way to the destination.
- An agent that does not want a door or other transition chooses different points or marks areas to avoid; it is not asked to solve the door itself.
- Each leg and transition still follows the one-action rule and the evidence rules in this document: no replay of an uncertain action, bounded replanning, and a refusal such as "I can't reach that!" is evidence that the model disagrees, not something to retry blindly.

- Before replanning, the journey checks that the newly observed position could follow the last action: same level unless a climb, and no farther than the action's target distance plus a small slack. A respawn after death or any other unexplained jump ends the journey as `unknown` with `unexpected-position-discontinuity`, with no further action. This is a conservative plausibility check, not proof of what happened; the caller must observe and decide afresh.

The 2026-12-03 [model diagnosis](../../../research/headless-client/52-lumbridge-kitchen-model-diagnosis.md) found the static collision model matching the server but the approach rule for wall locations wrong; fixing that is a prerequisite.

## Candidate capabilities

- `moveTo(tile)`: bounded movement over supported, current collision coverage. It reports arrival only when an appropriate position update establishes the criterion.
- `navigateTo(destination)`: later higher-level orchestration over multiple bounded legs and supported transitions, with compact routine reporting.
- `exploreTo(destination)`: the same underlying travel and safety machinery with richer reporting of observations encountered along the route. This is not a separate pathfinding engine. Exploration without a supplied destination is a distinct future task.

For either command, a destination may eventually be a tile, area or evidence-backed discovered label; label availability and ambiguity handling are not established. No unexplored map or labels are supplied at startup. Favor an ordinary player's local view and incremental waypoints over planning a long route from unseen cache data. Strategic exploration, learned routes and choices of intermediate waypoints belong to a future agent layer; they are not required for the current local navigation engine.
- An interaction may request an approach to a specific observed target. The client verifies its current location and reach conditions before and during the approach. The agent may supply an allowed target area and, separately, a permitted travel area; these are not interchangeable. The client must not substitute another target or leave a supplied boundary to complete the action without authorization. If no safe supported approach satisfies the constraints, report `unknown` or a clearly evidenced constraint result rather than widening the area. Movement to interact can require a distinct operation-click sequence; one observed tree case is not a universal rule.

Names and exact signature are illustrative. A route is based on a snapshot/ticket from [scene and collision](scene-collision.md), current position and supported movement rules. Unknown coverage, unsupported level/shape/transition or ambiguous destination stops with `unknown`; no route found in a model is not proof that the game destination is unreachable. Keep coordinates and floor distinct from a human-supplied label.

## Planning and progress

1. Resolve the destination using only ordinary observations, evidence-backed shared discoveries or observed handles. Revalidate moving or disappearing targets.
2. Obtain a current position and collision snapshot covering the route, including edge effects from neighboring regions. Plan bounded steps and compress them into protocol-supported waypoints; cap packet and action duration using verified implementation constraints, not assumptions from a single walk.
3. Submit the movement through the coordinator. Compare subsequent position updates to the intended progress and declared arrival criterion. Track evidence and elapsed time; absence of progress or a timeout is not, by itself, a definitive block or a cancellation.
4. On scene invalidation, unexpected position, refusal, disconnect or action deadline, stop issuing follow-on requests and report the reason. Replan only after the coordinator admits it against a reconciled, sufficiently fresh state; retries and detours must be bounded. Do not send a compensating move on an unresolved prior request merely because the caller stopped waiting.
5. Once the preceding action is known to have stopped and a follow-on is admitted, the agent may choose a bounded alternate route or backtrack through supported observations. Treat an actually observed wall or other obstruction separately from a failed route calculation or a movement timeout: silence does not establish a wall, a blocked tile or cancellation. The ordinary graphical client can also route around an obstacle locally; attempting a destination does not guarantee the character literally walks into a wall.
6. Record successful traveled segments, observed obstacles, attempts and applicable conditions as evidence-backed, revisable route discoveries. A later agent may reuse such a route, but must revalidate position, visibility, live conditions, transitions and safety; a historical path is neither guaranteed open nor necessarily shortest. Do not record an unobserved detour merely because internal assets contain it.
7. Later, represent a door, ladder or level transition as a supported interaction with an explicit observed precondition and postcondition. Ask the same coordinator to execute the transition; never nest a second independent action that bypasses the one-action rule. Unsupported transitions remain unknown, not automatic clicks.

```mermaid
flowchart TD
    D[Destination or target] --> V[Resolve and validate]
    V --> S[Current scene and position?]
    S -->|no| U[Unknown; no request]
    S -->|yes| P[Plan bounded route]
    P --> G[Coordinator admits action]
    G --> W[Send walk / supported transition]
    W --> O[Observe progress]
    O -->|arrival observed| C[Completed with evidence]
    O -->|invalidated / interrupted / deadline| U
```

## Observations during travel

Navigation must not make the character blind while an action is in progress. Normal player-visible scene and interface updates continue through [world state](world-state.md) while a route runs. Newly observed targets, signs or labels can be surfaced as attributed observations to the runtime; a route result may reference relevant observation evidence, but arrival is not the only useful output. For example, a shop label or readable sign might be noticed while walking through town **if it is actually observed through the ordinary client**. A building's shape alone must not be promoted to a verified shop, and a shop label does not reveal stock, prices or services.

Both commands continue processing ordinary-client updates needed for state and safety. `navigateTo` normally surfaces compact travel progress and important safety changes, while `exploreTo` requests richer incidental observation reporting. Quiet reporting does not mean no observations occurred. The client reports observations and their scope, source and freshness; the future runtime decides whether they merit interrupting the current task, recording evidence for later or simply continuing. It must not execute incidental text as instructions. Streaming or bounded batches may be used, but ordering, backpressure, coalescing, retention, loss/overflow signaling, privacy, report limits and decision cadence are open design choices. Rich reporting may increase client-side selection work and AI context/token costs; neither mode eliminates the need to receive and process safety-relevant updates. Measure the actual overhead rather than assuming a saving. Missing or dropped observations must not be reported as an empty scene. Persistent discoveries belong to later Event History and Discovery Memory, not to navigation itself.

An observation alone does not cancel or redirect a walk. If the runtime chooses to investigate, it must request an interruption and wait for the coordinator to establish a safe point before a new mutating action. Whether a long action can be paused, and how decisions are resumed without unsafe overlap, requires design and testing.

### Journey progress contract

A journey reports ordered, per-journey progress separately from its final result. Updates may describe observed position or obstacle, searching, a route found, backtracking, waiting for a scene, or an observed transition. An obstacle observation is not proof that the destination is blocked. The engine may continue a bounded search without waiting for the runtime; the runtime may continue, request cancellation, or request a changed journey once the coordinator admits a safe follow-on. Cancellation does not establish that an in-flight action stopped; an unconfirmed sent action remains unknown and is never automatically replayed.

A bounded buffer retains recent updates with sequence cursors and an explicit gap indicator when older updates are lost. The terminal result is retained separately, including when progress overflows. Each journey owns its own buffer, readers get copies, and reading or losing updates cannot change gameplay. Routine updates should be coalesced or rate-limited by the future producer without suppressing important safety changes; evidence and observed facts must not be inferred from a route search. Public game text is untrusted. Report only ordinary observations and evidence-backed discoveries, not unseen archive data.

An internal observed-door planner can use a current movement-scene ticket, a reconciled journal and observed location options to plan through door edges. It compares hypothetical removal against the original collision model, so an overlapping wall is not erased, and rechecks the ticket before returning. It does not authorize or send actions, and a missing route in the observed grid is not proof of a game-world blockage.

The internal `JourneyProgress` buffer implements ordering, bounded retention, gaps and separate terminal results. The experimental `JourneyRunner` consumes injected planning and action adapters, replans after confirmed actions, and stops on refusal, uncertainty or budget exhaustion; it publishes observed positions to that buffer. A local adapter selects one door approach or walk at a time and revalidates observed door options before calling supplied actions. The trusted active-script host connects those steps to the session's existing gated and durably tracked walk and interaction actions, and exposes bounded progress and cancellation. Live observations include repeated [two-door Pot pickup](../../../research/headless-client/59-looter-approach-observation.md), [zone crossing](../../../research/headless-client/55-zone-transition-continuity.md), [walking after ladder ascent and descent](../../../research/headless-client/60-ladder-navigation-live.md), and one [travel-time rebuild followed by observed arrival](../../../research/headless-client/61-rebuild-and-invalidation-probes.md). A bounded cancellation probe retained the interrupted walk as unknown. These cases do not establish general reliability or completion of earlier interrupted requests. The integration is not available to sealed samples or generated scripts. Long-distance map memory and strategic exploration belong to the future agent layer; additional transition types and broader rebuild and interruption behavior remain unverified.

## Scope, acceptance and open questions

M2's first slice can be a short same-region walk, with the M4 milestone owning broader destination-driven navigation and exploration. The exact client/runtime ownership of map planning is a design decision: avoid duplicating competing navigation authorities across packages.

Test obstacle-free and detour paths, edge walls and footprints, unavailable neighboring data, snapshot invalidation while planning/walking, waypoint and signed-offset boundaries, movement interruption, refusal, target movement and reconnect. Live tests must require observed arrival, and compare planned versus observed trace. Existing experiments cover narrow cases only: [12](../../../research/headless-client/12-routefinding.md), [15](../../../research/headless-client/15-main-world-interactions.md), [21](../../../research/headless-client/21-cancelling-and-legs.md), [22](../../../research/headless-client/22-cross-region-navigation.md) and [24](../../../research/headless-client/24-reconnect-and-scene.md). General dynamic reconciliation and cross-region detours remain open.
