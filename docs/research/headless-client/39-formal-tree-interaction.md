# Tree interaction through the formal client

[Experiment index](README.md) · [Tree research](20-world-object-tree.md) · [Three-tile walk](38-three-tile-walk.md)

## Authorization and success criterion

The owner approved the remaining headless-client work, including live actions on the disposable `test` character, which had been idle in the main world. Success was defined before running, using the rule in [decision 0013](../../decisions/0013-bounded-location-interaction.md): after one `Chop down` request, **either** the target location is observed to change, **or** a backpack gain and an experience gain are both observed. Messages are reported as evidence, not interpreted. Anything else is `unknown`, including a timeout. No other game action was authorized.

The run used `npm run bot -- --monitor --tree` with one 60-second deadline. The shared service was held by the devserver; no server was started.

## Observed result

The session reported 12 nearby locations whose client-visible name contained "tree" and which offered a chop option, all from refreshed zones within the local perception square. The nearest was chosen. The client sent one operation-click route (if needed) and option 1 in a single write, then collected evidence:

| Evidence | Observation |
|---|---|
| Message | "You swing your axe at the tree." |
| Message | "You get some logs." |
| Backpack | slot 16 went from empty to item 1511, count 1 |
| Experience | skill 8 went from 225 to 250 |
| Target location | id 1276 was replaced by id 1342 |

The outcome was `completed (outcome-observed)` with every criterion met, and the bot then kept observing position. The monitor displayed the script and the same events.

## Limits

- This is one tree and one outcome on one build. It does not show how long a refused or interrupted request would stay unresolved, or that every location option behaves this way.
- The route was planned from static assets and last-observed scene evidence, so the [freshness gap](34-scene-synchronization.md) remains; the server's own checks were authoritative.
- Item and skill numbers are reported as received. No meaning was assumed.
- The experience gain and backpack change are not attributed beyond occurring after the request. Other activity could have produced them.
- Item names, NPCs, dialogue and interfaces are not part of this slice.
