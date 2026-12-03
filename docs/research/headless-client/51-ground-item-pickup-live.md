# Dropping and taking an item, live

[Experiment index](README.md) · [Decision 0026](../../decisions/0026-nearby-objects-and-ground-item-interaction.md)

**Date:** 2026-12-03. **Revision:** LostCity Revision 274 on the existing remote server. **Setup:** the disposable account `test`, started through the bot service with the monitor running, default worker execution, no dev grants. The sample `items/drop-and-take.mjs` was chosen from the monitor's script route.

## Observations

1. The character had an uncut sapphire in backpack slot 0. The script requested the client's option 5 (`Drop`) for it; the backpack slot changed and the action completed (`inventory-changed`).
2. A walk five tiles east was refused before sending (`no-route-in-scene`). A second walk, five tiles in another direction, was sent and arrival was observed.
3. `nearbyObjects({ kind: 'ground-item' })` listed the stack at the drop tile, named by the client's own definition, with option 3 labelled `Take`.
4. `interact(stack, 3)` walked back, sent the ground-item request, and the sapphire reappeared in backpack slot 0. The outcome was `completed` (`outcome-observed`).
5. The bot was stopped. Its logout was `closed` and the recovery marker archived on its own, recording the tracked actions as an `inventory` interaction, a refused walk, a completed walk and a `ground-item` interaction.

## Not shown

Items other than this one, stacks with several items, a pickup across a zone boundary, another player's drop, and a stack removed before the request. Taking back an item the same character dropped does not show how the server treats other players' items. The client's own Take option for a ground item was used; no server state was edited.
