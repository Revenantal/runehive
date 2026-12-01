# Scene synchronization and packet fragmentation

[Experiment index](README.md) · [One-tile walk](33-fresh-account-walk.md) · [Collision design](../../system/headless-client/engines/scene-collision.md)

## Question

Can an ordinary revision-274 client prove that its reconstructed collision scene is current when it sends a walk, using the pinned server protocol and no server changes?

## Source observations

- In pinned `lostcity/engine/src/engine/World.ts`, `processClientsOut()` calls `updateMap()`, `updatePlayers()`, `updateNpcs()`, then `updateZones()`; inventory, stats and other conditional output follow. `NetworkPlayer.updateZones()` sends full and partial zone updates for active zones. Consequently a `PLAYER_INFO` after a refresh orders that refresh before the packet, but is not an end-of-current-tick marker. More zone updates may follow it.
- `NetworkPlayer.writeInner()` encodes and sends individual server messages. Neither an individual transport chunk nor an apparently empty receive buffer is a documented tick boundary; TCP can split or combine messages. Post-zone inventory or stat messages are conditional, so their presence is not a generally available marker.
- `World.cycle()` processes client input and gameplay before producing that tick's zone and player output. For a continuously connected player, ordered output implies a later `PLAYER_INFO` follows the previous tick's zone messages, but it precedes this tick's zone messages. It is at most an as-of-previous-output observation, not proof of the scene used when a new walk is processed.
- The pinned client protocol declares `NO_TIMEOUT` and `MAP_BUILD_COMPLETE`, but `ClientGameProtRepository` registers neither a decoder nor handler. `NetworkPlayer.read()` consumes a recognized packet and only dispatches when a decoder exists, so these packets do not yield a request-specific acknowledgement through that path. This is source evidence for the pinned engine, not a live proof about the running world or every possible ordinary request. `CHAT_SETMODE` is not a read-only barrier: its handler mutates chat settings and contacts the friend server. We have not identified a safe read-only round-trip barrier.
- Even a marker that orders earlier updates would not freeze later world changes while the walk travels to the server. Any design must distinguish a coherent observation as of a marker from a claim that no unseen concurrent change can exist. Server-side collision checking is not itself proof of arrival, lack of side effects, or safe follow-on.

These are pinned-source findings, not proof of the exact remote runtime build. The live one-tile result confirms arrival for that one request only and does not resolve these questions.

## Conservative implementation follow-up

A fragmented incoming frame may contain an as-yet undecoded scene change. The formal packet framer now reports an incomplete frame; session freshness invalidates existing tickets and refuses new ones while any frame is incomplete. An active movement whose scene ticket has been invalidated remains unknown even if a simultaneous position update reports its destination; later updates cannot silently clear that invalidated ticket. Synthetic tests cover split frames and this simultaneous case. This closes a local known-input gap, but **does not solve unseen or in-flight packets**: the default live-scene verifier remains closed and no public movement API is exposed.

A separate internal movement-scene gate now also requires an independently supplied, current perception-coverage ticket. It masks tiles not covered by that evidence, refuses malformed or wrong-level coverage and invalidates the movement ticket when perception expires. Its accepting coverage fixtures are synthetic; there is no real perception provider or proven observation boundary yet. Masking alone does not establish that route outcomes, timing or other behavior cannot reveal hidden asset information. This is a fail-closed prerequisite, not a discovered-map feature or authorization for a live walk.

## Remaining work

Two executions can produce the same client-visible packet history while a location has changed on the server in only one of them and its update has not arrived. An external client cannot distinguish those executions merely by inspecting its received bytes. Even an as-of barrier cannot prevent another change after the barrier. Thus a requirement that a snapshot be proven identical to server state at action time needs a stronger assumption or server support; it cannot be inferred from silence or an empty socket.

Investigate whether an ordinary, read-only request and response can provide a source-supported ordering barrier, what it actually fences, and whether it has side effects or timing assumptions. Separately specify what an action promises under concurrent changes, including normal server collision, arrival evidence, cancellation/unknown handling, and map-privacy effects. The owner subsequently selected a bounded latest-observed walking contract in [decision 0011](../../decisions/0011-latest-observed-walking.md); this does not establish perception coverage, validate scene replay or approve an additional live action. If those guarantees cannot meet the current safety contract, present the limitation and alternatives to the owner instead of promoting a heuristic. No live actions were performed for this source investigation.

## Resolution

No source-supported read-only barrier was found, so no proof of server-time freshness is claimed. [Decision 0012](../../decisions/0012-bounded-same-region-walking.md) accepts the bounded last-observed contract for short same-region walking, with a fixed local perception square and the refresh-pattern verifier. Two [live walks](38-three-tile-walk.md) arrived as expected; that evidence does not remove the in-flight-change gap.
