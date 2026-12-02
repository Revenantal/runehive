/**
 * Adds the client's item names to the observed inventory, only for items the server reported.
 * The definition tables stay on the host; a script receives plain copied labels, never the table.
 * `names` says whether labels were available: `unavailable` means names are null because they
 * were not loaded (yet), not because the items have no name.
 */
export function labelledPlayer(player, labels) {
  const label = (container, ready) => ({
    ...container,
    slots: container.slots.map((slot) => ({
      ...slot,
      name: ready ? labels.itemName(slot.item) : null,
    })),
  });
  return Object.freeze({
    ...player,
    groundItems: () => {
      const view = player.groundItems();
      const ready = labels.ready();
      return {
        names: ready ? 'ready' : 'unavailable',
        status: view.status,
        items: view.items.map((item) => ({
          ...item,
          name: ready ? labels.itemName(item.item) : null,
        })),
      };
    },
    npcs: () => {
      const view = player.npcs();
      const ready = labels.ready();
      return {
        names: ready ? 'ready' : 'unavailable',
        status: view.status,
        npcs: view.npcs.map((npc) => {
          const label = ready ? labels.npc(npc.type) : null;
          return { ...npc, name: label?.name ?? null, options: label?.options ?? [] };
        }),
      };
    },
    inventory: () => {
      const view = player.inventory();
      const ready = labels.ready();
      return {
        names: ready ? 'ready' : 'unavailable',
        backpack: label(view.backpack, ready),
        worn: label(view.worn, ready),
      };
    },
  });
}
