# `session.player.groundItems()`

[API index](README.md)

`groundItems(): { status, names, items }` synchronously returns a copy of the item stacks the server reports lying on the ground near the character, as `{ item, count, tile, name, options }` ordered by tile. `options` lists the client's numbered options for that item (`[{ number, label }]`, `[]` until definitions load); use [`nearbyObjects`](nearby-objects.md) with [`interact`](interact.md) to act on one.

- `item` is the server's item id. The host adds `name`, the client's own name for that observed item; `names` is `'ready'` once definitions loaded and `'unavailable'` before that or if loading failed (then every `name` is `null`, meaning *not loaded*).
- `status: 'known'`: the view is current. An empty list means no items were reported in the covered zones, not that none exist elsewhere.
- `status: 'stale'`: the connection was lost; the list is what was last observed.
- `status: 'unknown'`: nothing observed yet, or a zone update could not be followed exactly, after which the view stays unknown for the rest of the session.

**Coverage.** The server keeps only the zones within three zones of the character's own zone (a 7×7 window of 8×8 tiles) in sync, and sends a full update when a zone enters it. The view lists items only for zones that received that full update and are still inside the window, and on the character's current level. Items elsewhere are omitted, never guessed. Item changes follow the ordinary client's rules: adds, removals and count changes by item id; an item the character itself dropped is added once, not twice when it is revealed to others.

Items not yet visible to the character (such as another player's private drop) are not reported. Picking an item up is done with [`interact`](interact.md) on an entry from [`nearbyObjects`](nearby-objects.md), not by this view. This sends no packets and does not wait.
