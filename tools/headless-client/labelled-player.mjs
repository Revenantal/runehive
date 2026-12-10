/**
 * Adds the client's item names to the observed inventory, only for items the server reported.
 * The definition tables stay on the host; a script receives plain copied labels, never the table.
 * `names` says whether labels were available: `unavailable` means names are null because they
 * were not loaded (yet), not because the items have no name.
 */
export function labelledPlayer(player, labels) {
  const label = (container, ready, backpack = false) => ({
    ...container,
    slots: container.slots.map((slot) => ({
      ...slot,
      name: ready ? labels.itemName(slot.item) : null,
      noted: ready ? (labels.itemNoted?.(slot.item) ?? null) : null,
      ...(backpack && { options: ready ? (labels.inventoryOptions?.(slot.item) ?? null) : null }),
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
          options: ready ? (labels.groundOptions?.(item.item) ?? []) : [],
        })),
      };
    },
    ...(player.nearbyObjects && {
      nearbyObjects: (filter) => {
        const view = player.nearbyObjects(filter);
        if (view.status !== 'known') return view;
        const ready = labels.ready();
        return {
          ...view,
          objects: view.objects.map((object) =>
            object.kind === 'ground-item'
              ? {
                  ...object,
                  name: ready ? labels.itemName(object.item) : null,
                  options: ready ? (labels.groundOptions?.(object.item) ?? []) : [],
                }
              : object,
          ),
        };
      },
    }),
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
    dialogue: () => {
      const view = player.dialogue();
      const speaker = view.page?.speaker;
      if (speaker?.kind !== 'npc') return view;
      const named = labels.ready() ? labels.npc(speaker.npcType) : null;
      return {
        ...view,
        page: { ...view.page, speaker: { ...speaker, name: named?.name ?? null } },
      };
    },
    ...(player.interactNpc && {
      /** Talks to an NPC by the option the client labels `Talk-to`; refuses if it has none. */
      talkTo: (npc, signal) => {
        const option = npc?.options?.find((entry) => entry.label.toLowerCase() === 'talk-to');
        if (!option)
          return Promise.resolve({
            status: 'unknown',
            reason: 'option-unavailable',
            requestSent: false,
            page: player.dialogue().page,
          });
        return player.interactNpc({ index: npc.index, type: npc.type }, option.number, signal);
      },
    }),
    inventory: () => {
      const view = player.inventory();
      const ready = labels.ready();
      return {
        names: ready ? 'ready' : 'unavailable',
        backpack: label(view.backpack, ready, true),
        worn: label(view.worn, ready),
      };
    },
  });
}
