# `session.player.npcs()`

[API index](README.md)

`npcs(): { status, names, npcs }` synchronously returns a copy of the NPCs the server currently reports in view, ordered by `index`.

Each NPC is `{ index, type, tile, name, options }`:

- `index` identifies the NPC while it stays in view; it can be reused for another NPC after it leaves.
- `type` is the server's NPC type id, kept current when the server changes it.
- `tile` is `{ x, z, level }`, or `null` if the character's own position was not known when the NPC appeared. The tile follows the NPC's reported steps; it is the last observed tile, not a promise of where the NPC is now.
- `name` and `options` are the client's own label and numbered menu options (`[{ number, label }]`) for that NPC type, added by the host only for NPCs in this list. `names` is `'ready'` once definitions have loaded and `'unavailable'` before that or if loading failed; then `name` is `null` and `options` is empty, which means *not loaded*, not *nameless*.

`status` is `known` while the connection is current, `stale` after it is lost (the list is the last observed one), and `unknown` before the first update or after the update stream could not be followed. `unknown` does **not** mean no one is nearby.

The view follows the ordinary client's NPC update, including its extended attributes: they are read to stay in sync, and only a type change is kept. Animations, speech and hit points are not part of this view. If an update cannot be followed exactly, the whole view becomes `unknown` for the rest of the session instead of guessing. This sends no packets and does not wait. Acting on an NPC is done with [`interactNpc`](interact-npc.md).
