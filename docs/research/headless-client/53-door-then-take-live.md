# Opening a door, then taking an item behind it, live

[Experiment index](README.md) · [Diagnosis](52-lumbridge-kitchen-model-diagnosis.md)

**Date:** 2026-12-03. **Setup:** the disposable account `adrian` in the Lumbridge kitchen, started through the bot service with the monitor, debug mode and dev tools on, running the sample `items/greedy-looter.mjs`. No grants were sent.

## Observations

1. After the wall-location approach fix, the script's `interact` on the `Door` at (3208, 3211) walked onto the door tile and sent `Open`. The outcome was `completed` (the door location was observed to change).
2. The next stack requests were first refused as `scene-or-position-unavailable` for a moment while the scene settled, then, after the script waited and retried, the Pot at (3210, 3212) on a table tile north of the wall was taken (backpack slot filled, outcome `completed`).
3. The looter then tried other doors for stacks with no route. It opened a second `Door` at (3215, 3211) and, wrongly, a `Trapdoor` at (3209, 3216) because its name contains "door"; that is now excluded. Other stacks, the Jug (3212, 3212), the Mind rune (3206, 3208) and a Bronze arrow (3205, 3227), still returned `no-route-in-scene`. The Pot respawned and was taken again.

## Not shown

Why the Mind rune has no route: the static model suggests a free neighbour at (3206, 3209), so the live scene grid probably masks or differs there, which is unexplained. Large doors, other door shapes and ladders were not exercised. Taking an item the server respawns is not evidence about ordinary item ownership.
