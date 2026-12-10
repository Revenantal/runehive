# `session.player.inventory()`

[API index](README.md)

`inventory(): { names, backpack: ContainerView; worn: ContainerView }` synchronously returns a copy of the items the server last reported for the backpack and the worn equipment. Each `ContainerView` is `{ status, slots }`:

- `status: 'known'`: the server has reported this container in the current session. `slots` lists only occupied slots as `{ slot, item, count }`, ordered by slot. An empty `slots` list on a known container means it was observed empty.
- `status: 'unknown'`: nothing has been reported yet, or a malformed or out-of-sync update made the evidence unusable. `slots` is empty and **does not mean the container is empty**.
- `status: 'stale'`: the connection was lost or failed; `slots` is the last observed contents and may be out of date.

`item` is the server's numeric item id. When the host runs the script it adds `name` to each slot: the client's own name for that observed item. The definition table itself is never given to the script ([decision 0017](../../../../docs/decisions/0017-scripts-see-client-perception.md)). `names` is `'ready'` once definitions loaded and `'unavailable'` before that or if loading failed; then every `name` is `null`, which means *not loaded*, not *nameless*. The bot host adds `noted` to each observed slot: `true` for a certificate template, `false` for an ordinary item, or `null` if its definition is unavailable. Noted items can share the ordinary item's display name; check `noted` before using an item as a tool. The bot host also adds `options` to each backpack slot: a list of `{ number, label }` from the client's item definition, or `null` when definitions are unavailable. These are options offered by the client, not proof that an action will succeed. Worn slots do not have this field. The package alone returns ids only; names and options come from the host. Slot positions change when items move, so read the slot from a fresh call, never reuse an old one.

```ts
const { backpack } = player.inventory();
if (backpack.status === 'known') console.log(backpack.slots.length, 'items');
```

This sends no packets and does not wait. The components are those the shared server was observed to use (backpack 3214, worn 1688).
