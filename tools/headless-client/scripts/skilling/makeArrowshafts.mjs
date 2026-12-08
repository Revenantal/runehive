const defaultTarget = 100;

/** Gathers logs and fletches them until the requested number of shafts is observed. */
export async function run(player, signal, target = defaultTarget) {
  const { inventory, dialogue, world, wait, halt, run: safely } = player.helpers;
  return safely(async () => {
    if (!Number.isSafeInteger(target) || target < 1) halt('Invalid arrow shaft target.');
    if (typeof player.useInventoryOnInventory !== 'function')
      halt('Item-on-item action is unavailable in this script host.');
    const acknowledgeLevelUp = dialogue.continueAfterMessage(
      /^Congratulations, you just advanced an? .+ level\.$/i,
      'Level-up acknowledgement',
    );

    while (!signal.aborted) {
      await acknowledgeLevelUp();
      const shafts = inventory.count(/^arrow shafts?$/i);
      if (shafts >= target)
        return { status: 'success', message: `Finished: ${shafts} arrow shafts observed.` };
      const knife = inventory.require(/^knife$/i, 'A knife');
      const logs = inventory.find(/^logs$/i);
      if (logs) {
        const beforeLogs = inventory.count(/^logs$/i);
        await inventory.useOn(knife, logs, 'Knife-on-logs');
        await dialogue.select(/\barrow shafts?\b/i);
        await wait.until(
          () =>
            inventory.count(/^arrow shafts?$/i) > shafts && inventory.count(/^logs$/i) < beforeLogs,
          acknowledgeLevelUp,
        );
      } else {
        if (inventory.full()) halt('Backpack is full; cannot gather logs.');
        await world.interact(/^tree$/i, /chop/i, { until: 'location-changed' }, 'Tree interaction');
        await wait.until(() => inventory.find(/^logs$/i) !== null, acknowledgeLevelUp);
      }
    }
    return { status: 'warning', message: 'Cancelled; no unobserved outcome was assumed.' };
  });
}
