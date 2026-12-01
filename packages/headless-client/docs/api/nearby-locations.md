# `session.player.nearbyLocations()`

[API index](README.md)

Present only when the host passed `{ walking: { source }, interaction: true }` ([decision 0013](../../../../docs/decisions/0013-bounded-location-interaction.md)). Returns `{ status: 'unknown' }` or `{ status: 'known', locations }`, where each location has `id`, `name`, `tile`, `distance` (tiles) and `options` (`{ number, label }`, the numbered choices the ordinary client would show). Locations are sorted nearest first.

```ts
const view = player.nearbyLocations();
if (view.status === 'known') console.log(view.locations[0]);
```

The list covers only zones this session has been refreshed for, within 12 tiles of the observed position, and only while the refresh evidence is accepted. Locations with no visible option are omitted. `unknown` means no current evidence (not yet logged in far enough, assets not prepared, or a scene change). It is synchronous, sends nothing, and does not claim that the list is complete or that an object remains.
