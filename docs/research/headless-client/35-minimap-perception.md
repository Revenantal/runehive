# Minimap perception and location uncertainty

[Experiment index](README.md) · [Discovered world map design](../../system/discovered-map.md) · [Collision design](../../system/headless-client/engines/scene-collision.md)

## Question

Which minimap details could an ordinary Revision 274 player perceive, and can a decoded scene or client asset be treated as an equivalent observation for the discovery-first boundary?

## Pinned-client source observations

In `lostcity/webclient/src/client/Client.ts`, `minimapBuildBuffer(level)` renders ground and some location details across a `BuildArea.SIZE` buffer, using map-level flags including `VisBelow`. It also builds map-function icon entries from scene locations. Building that off-screen buffer is not the same as displaying every tile or icon to the player.

The minimap drawing code uses the local player's position, camera yaw, minimap angle and zoom; it draws a masked 146-by-151-pixel viewport from the larger buffer. NPC, player and other dots are separately selected and drawn. `minimapDrawDot` suppresses dots whose unrotated squared relative distance exceeds 6,400 in its drawing units and applies masking for some nearer edge cases; the display also depends on client state and map assets. When the minimap is disabled, the normal map is not drawn. These are source observations, not a validated coverage algorithm or evidence of what a particular live character saw.

Some map-function icons are shifted from the source object's tile using up to ten random collision-checked steps, bounded near that tile, before they are drawn. The code exempts certain function IDs, but their semantics are not established here. Thus a minimap icon must not automatically be treated as an exact object position, a text label, proof of a particular store, or proof of current stock. Its apparent screen position and the underlying cached object placement are different sources of information. Even an icon present in an off-screen buffer is not necessarily visible in the displayed minimap.

## Consequences and open work

- Nine loaded regions or a 104-by-104 build area are **not** a perception mask. A headless client must not convert cache placement records or the whole minimap buffer into agent knowledge merely because they were loaded.
- A future perception policy must account for the displayed mask, rotation, zoom, floors, drawing rules, minimap state and relevant 3D view/occlusion. Pixels and icons can support bounded observations, but do not automatically reveal underlying IDs, descriptions or collision. Claims and pins need source and spatial uncertainty.
- The current internal movement scene requires separate perception-coverage evidence and fails closed without it. No actual provider or general visual-equivalence test exists. It is not yet established that the selected tile mask corresponds to ordinary player perception or that action outcomes cannot leak unseen information.
- Next work should derive and synthetically test a specific narrow perception rule, compare against the pinned graphical client, and distinguish geometric visibility from collision knowledge. Live verification requires a separate read-only protocol and owner-approved account when needed. Do not widen movement or map knowledge on this source inspection alone.
