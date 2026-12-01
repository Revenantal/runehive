# 0011. Walking uses last-observed evidence, not a frozen-world claim

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

The server can change locations while ordinary network updates are in transit. A player-update marker orders some earlier messages but does not prove the next walk will use exactly the same server state. Waiting for silence, a socket chunk or a response cannot freeze future world changes. The owner chose an explicitly bounded latest-observed contract rather than requiring an impossible general proof that no concurrent update exists.

## Decision

Design ordinary walking around supported, sufficiently fresh **last-observed** position and scene evidence and separately established ordinary-player perception coverage. Plan only through covered, discovered space; retain client asset privacy and never characterize unobserved space as known. State that in-flight changes may exist and do not claim the server state is frozen. Recheck evidence immediately before an ordinary walk and invalidate on relevant observations, incomplete packets, unsupported updates or lost continuity.

Distinguish request submission, observed arrival, and a safe follow-on. Report timeout, disconnect, scene invalidation and uncertain sends as unknown, not blockage or cancellation; block unsafe follow-on actions until independently resolved. Preserve the owner's session and per-action approval boundaries. This decision does not itself approve a new live test, prove any particular coverage algorithm, implement public walking, or authorize game actions outside ordinary protocol.

## Human-interrupted walks

A viewer's input during a walk leaves that walk's outcome unknown. A later ordinary walk may supersede that specific unknown once the earlier write has settled and fresh position and scene evidence pass the usual checks. It is a new request, not proof that the earlier walk completed or that the server accepted either click. Other uncertain outcomes, including timeouts and failed writes, remain gated. The pinned server replaces its waypoint queue for accepted ordinary move clicks, but may refuse a click, so a new walk still needs its own observed arrival. Unknown interactions are not covered by this exception.

### Scene changes during a settled walk

The same exception applies when the scene evidence behind an in-flight walk is invalidated (a location change, zone refresh or incomplete frame arrives) after the walk's write has settled. Live evidence on 2026-12-01 showed a walk that was sent, invalidated about a second later and then observed at its destination, after which the loop stayed blocked as `action-unresolved` with nothing sent. The earlier walk stays `unknown / observation-invalidated`; a later walk needs a fresh scene ticket and an unchanged observed position, so it is planned from current evidence rather than the lost one. A timeout, cancellation or failed write does not become releasable by a later scene change, and a pending write still blocks every follow-on walk.

Logout follows the same boundary: a walk left unknown only because its evidence was lost after the write settled no longer stops a logout request, since ending the session is not a walk and a refused logout leaves the account held by the server. An active walk, a pending write, and an unknown outcome after a timeout, cancellation or failed write still block it. Interactions remain gated as before.

## Consequences

The contract is achievable without server modification but does not promise a hazard-free world or server-side collision accuracy. Perception rules, refresh semantics, action recovery across sessions, map-information side channels, and validation against the actual running revision still need work before public movement is enabled. See [synchronization research](../research/headless-client/34-scene-synchronization.md) and the [action coordinator](../system/headless-client/engines/action-coordinator.md).
