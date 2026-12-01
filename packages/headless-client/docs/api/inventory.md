# `session.player.inventory()`

[API index](README.md)

`inventory(): { backpack: ContainerView; worn: ContainerView }` synchronously returns a copy of the items the server last reported for the backpack and the worn equipment. Each `ContainerView` is `{ status, slots }`:

- `status: 'known'`: the server has reported this container in the current session. `slots` lists only occupied slots as `{ slot, item, count }`, ordered by slot. An empty `slots` list on a known container means it was observed empty.
- `status: 'unknown'`: nothing has been reported yet, or a malformed or out-of-sync update made the evidence unusable. `slots` is empty and **does not mean the container is empty**.
- `status: 'stale'`: the connection was lost or failed; `slots` is the last observed contents and may be out of date.

`item` is the server's numeric item id. Names and options are not part of this view yet; the host will resolve them only for observed items ([decision 0017](../../../../docs/decisions/0017-scripts-see-client-perception.md)). Slot positions change when items move, so read the slot from a fresh call, never reuse an old one.

```ts
const { backpack } = player.inventory();
if (backpack.status === 'known') console.log(backpack.slots.length, 'items');
```

This sends no packets and does not wait. The components are those the shared server was observed to use (backpack 3214, worn 1688).
