import { setTimeout as delay } from 'node:timers/promises';

const defaultTarget = 100;
const pause = (signal) => delay(250, undefined, { signal }).catch(() => {});
const count = (backpack, name) =>
  backpack.slots
    .filter((item) => name.test(item.name ?? ''))
    .reduce((sum, item) => sum + item.count, 0);
const report = (message, status = 'warning') => ({ status, message });

/** Gathers ordinary logs and fletches them one at a time until at least 100 shafts are observed. */
export async function run(player, signal, target = defaultTarget) {
  if (!Number.isSafeInteger(target) || target < 1) return report('Invalid arrow shaft target.');
  if (typeof player.useInventoryOnInventory !== 'function')
    return report('Item-on-item action is unavailable in this script host.');
  const skipped = new Set();
  let treeViewKey = null;
  let messageCursor = 0;
  let levelUpPending = false;
  const acknowledgeLevelUp = async () => {
    const messages = player.messages(messageCursor);
    if (messages.status !== 'known' || messages.missed)
      return 'Game message observation unavailable.';
    for (const message of messages.messages) {
      messageCursor = message.seq;
      if (/^Congratulations, you just advanced an? .+ level\.$/i.test(message.text))
        levelUpPending = true;
    }
    const dialogue = player.dialogue();
    if (levelUpPending && dialogue.status === 'known' && dialogue.page?.canContinue) {
      const result = await player.continueDialogue(signal);
      if (result.status !== 'completed') return `Level-up acknowledgement: ${result.reason}.`;
      levelUpPending = false;
    }
    return null;
  };
  while (!signal.aborted) {
    const levelIssue = await acknowledgeLevelUp();
    if (levelIssue) return report(levelIssue);
    const backpack = player.inventory().backpack;
    if (backpack.status !== 'known') return report('Backpack observation unavailable.');
    const shafts = count(backpack, /^arrow shafts?$/i);
    if (shafts >= target) return report(`Finished: ${shafts} arrow shafts observed.`, 'success');
    const knife = backpack.slots.find((item) => /^knife$/i.test(item.name ?? ''));
    if (!knife) return report('A knife is required in the backpack.');
    const logs = backpack.slots.find((item) => /^logs$/i.test(item.name ?? ''));
    if (logs) {
      const beforeLogs = count(backpack, /^logs$/i);
      const used = await player.useInventoryOnInventory(
        { slot: knife.slot, item: knife.item },
        { slot: logs.slot, item: logs.item },
        signal,
      );
      if (used.status !== 'completed') return report(`Knife-on-logs: ${used.reason}.`);
      let dialogue = player.dialogue();
      while (
        !signal.aborted &&
        dialogue.status === 'known' &&
        dialogue.page?.choices === 'incomplete'
      ) {
        await pause(signal);
        dialogue = player.dialogue();
      }
      const choice = Array.isArray(dialogue.page?.choices)
        ? dialogue.page.choices.find((item) => /\barrow shafts?\b/i.test(item.text))
        : undefined;
      if (dialogue.status !== 'known' || !choice) return report('Arrow shaft option not observed.');
      const selected = await player.chooseDialogue(choice.number, signal, {
        page: dialogue.page.page,
        text: choice.text,
      });
      if (selected.status !== 'completed')
        return report(`Arrow shaft selection: ${selected.reason}.`);
      while (!signal.aborted) {
        const current = player.inventory().backpack;
        if (current.status !== 'known') return report('Backpack observation lost after fletching.');
        if (count(current, /^arrow shafts?$/i) > shafts && count(current, /^logs$/i) < beforeLogs)
          break;
        const issue = await acknowledgeLevelUp();
        if (issue) return report(issue);
        // The choice may finish after a level-up closes. Do not replay it or infer failure;
        // continue observing until inventory proves the result or the caller cancels.
        await pause(signal);
      }
      continue;
    }
    if (backpack.slots.length >= 28) return report('Backpack is full; cannot gather logs.');
    const view = player.nearbyLocations();
    const position = player.position();
    if (position.status === 'stale') return report('Position observation lost.');
    if (view.status !== 'known' || position.status !== 'known') {
      await pause(signal);
      continue;
    }
    const trees = view.locations.filter(
      (item) =>
        /^tree$/i.test(item.name) && item.options.some((option) => /chop/i.test(option.label)),
    );
    const key = (item) => `${item.id}:${item.tile.x}:${item.tile.z}:${item.tile.level}`;
    const nextViewKey = JSON.stringify([position.tile, trees.map(key).sort()]);
    if (treeViewKey !== nextViewKey) {
      skipped.clear();
      treeViewKey = nextViewKey;
    }
    const tree = trees.find((item) => !skipped.has(key(item)));
    if (!tree) {
      // There may be a respawn or a changed scene later; no observed route is not proof of blockage.
      await pause(signal);
      continue;
    }
    const option = tree.options.find((item) => /chop/i.test(item.label));
    const outcome = await player.interact(tree, option.number, signal, {
      until: 'location-changed',
    });
    if (outcome.status === 'completed') continue;
    if (!outcome.requestSent && outcome.reason === 'no-route-in-scene') {
      skipped.add(key(tree));
      continue;
    }
    return report(`Tree interaction: ${outcome.reason}.`);
  }
  return report('Cancelled; no unobserved outcome was assumed.');
}
