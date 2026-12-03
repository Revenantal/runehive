/** Declared data the host reads; the script never evaluates its own trigger. */
export const eventScript = {
  label: 'Bury bones',
  description: 'When bones enter the backpack, bury them.',
  priority: 'normal',
  trigger: { kind: 'inventory', item: 'Bones' },
  maxRunMs: 60000,
  maxActions: 30,
};

/** Buries every bone in the backpack, one at a time, stopping if an action does not complete. */
export async function run(player, signal, event) {
  if (event.delta <= 0) return;
  for (let buried = 0; buried < 28 && !signal.aborted; buried++) {
    const { backpack } = player.inventory();
    const bone =
      backpack.status === 'known' && backpack.slots.find((slot) => slot.name === 'Bones');
    const bury = bone?.options?.find((option) => /bury/i.test(option.label));
    if (!bone || !bury) return;
    const outcome = await player.interactInventory(
      { slot: bone.slot, item: bone.item, option: bury.number },
      signal,
    );
    if (outcome.status !== 'completed') return;
  }
}
