# `session.player.nearbyObjects(filter?)`

[API index](README.md)

`nearbyObjects(filter?: { kind?: 'location' | 'ground-item' }): NearbyObjects` lists, in one view, everything near the character that the ordinary client would offer options for. It extends [`nearbyLocations`](nearby-locations.md) with dropped items, so a script can look for either, or both, and act on any entry with [`interact`](interact.md).

```ts
const view = player.nearbyObjects({ kind: 'ground-item' });
// { status: 'known', objects: [...], sources: { locations: false, groundItems: true } }
const bones = view.objects.find((entry) => entry.name === 'Bones');
const take = bones?.options.find((entry) => entry.label === 'Take');
const outcome = await player.interact(bones, take.number, AbortSignal.timeout(30000));
```

Each entry has a `kind`, a `tile`, a Chebyshev `distance` and numbered `options` (`{ number, label }`), sorted by distance then tile:

- `kind: 'location'` is a static interactable object such as a tree or door, with `id` and `name` as in `nearbyLocations`.
- `kind: 'ground-item'` is a dropped item stack, with `item` (the server's id), `count` and `name` (the client's own name, `null` until definitions load). `options` are the client's labels for it; `Take` is normally option 3 and the list is empty until definitions load.

Pass `{ kind }` to see only one kind. `sources` says which kinds were actually observed in this answer: a `false` source is **unknown, not empty** (for example, scene evidence for locations is unavailable, or the ground-item view is stale). `status` is `'unknown'` when neither source is known or the filter is invalid. Nothing is sent and nothing waits.

Ground items follow the coverage rules in [`groundItems`](ground-items.md), within the character's local perception square and level.
