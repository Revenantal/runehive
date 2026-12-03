# Lumbridge kitchen: why the looter could not take a Pot or open a Door

[Experiment index](README.md) · [Navigation engine](../../system/headless-client/engines/navigation.md)

**Date:** 2026-12-03. **Tool:** `npm run scene:dump -- --bot adrian --radius 9 --reach 3210,3212` (`tools/headless-client/scene-dump.mjs`). It rebuilds the **static** collision model for the character's region from the same client archives the host uses and prints it, with named locations and a reach explanation. It does not include live door changes and it is not the authority; the server is.

## Observations

- `adrian` stood at (3208, 3210). A `Door` (id 1530, option `Open`, shape 0, rotation 1) is at (3208, 3211), and a `Table` (id 594) occupies the row at z = 3212, which includes the Pot's tile (3210, 3212).
- The model shows one continuous wall edge between z = 3211 and z = 3212 across x = 3205 to 3216. The Pot is on a blocked table tile north of that wall, so there is no reachable side without opening the door. The model's "no route" for the Pot after the wall-aware approach fix matched the map.
- `interact` on the Door from (3208, 3210) drew the server's "I can't reach that!". The server code (`ReachStrategy.reachWall1`) treats a straight wall facing north as reached from the loc tile itself, from the tile across the wall (north), or from its east and west neighbours when unblocked. It does **not** accept the tile south of it. Our approach treated every location as a rectangle and accepted any edge-adjacent tile, which is the wrong rule for wall-shaped locations (shapes 0 to 3 and 9).

## Conclusions

1. The static collision model agreed with the observed behaviour here. The earlier hypothesis that the model was wrong was not supported.
2. The defect is the **approach rule for wall locations** (doors, gates), not the grid.
3. The Pot cannot be taken until the door is open, so a navigation engine needs a plan that opens doors in the way.

## Not shown

Whether opening this door updates the collision model from observed location changes, which is unverified. Nothing here covers ladders, stairs or trapdoors, or any region other than this one.
