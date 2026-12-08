const defaultTarget = 100;

/** Gathers logs and fletches them until the requested number of shafts is observed. */
export async function run(player, signal, target = defaultTarget) {
  const { inventory, dialogue, world, wait, halt, run: safely } = player.helpers;

  return safely(async () => {
    if (!Number.isSafeInteger(target) || target < 1) halt('Invalid arrow shaft target.');
    if (typeof player.useInventoryOnInventory !== 'function')
      halt('Item-on-item action is unavailable in this script host.');

    while (!signal.aborted) {
      const shafts = inventory.count('Arrow shaft');
      if (shafts >= target)
        return { status: 'success', message: `Finished: ${shafts} arrow shafts observed.` };

      const knife = inventory.require('Knife', 'A knife');
      const logs = inventory.find('Logs');

      if (logs) {
        const beforeLogs = inventory.count('Logs');

        await inventory.useOn(knife, logs, 'Knife-on-logs');
        await dialogue.select('15 Arrow Shafts');
        await wait.until(
          () => inventory.count('Arrow shaft') > shafts && inventory.count('Logs') < beforeLogs,
        );
      } else {
        if (inventory.full()) halt('Backpack is full; cannot gather logs.');

        await world.interact(
          'Tree',
          'Chop down',
          { until: 'location-changed' },
          'Tree interaction',
        );
        await wait.until(() => inventory.find('Logs') !== null);
      }
    }

    return { status: 'warning', message: 'Cancelled; no unobserved outcome was assumed.' };
  });
}
