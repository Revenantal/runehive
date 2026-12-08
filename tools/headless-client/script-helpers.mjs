/** A deliberate script stop that preserves the observed reason rather than retrying an action. */
export class ScriptHalt extends Error {}

/** Adds optional, ordinary-player convenience helpers without replacing the underlying primitives. */
export function withScriptHelpers(player, signal) {
  const stop = (message) => {
    throw new ScriptHalt(message);
  };
  const matches = (pattern, text) => {
    if (typeof text !== 'string') return false;
    if (typeof pattern === 'string') return text.toLowerCase() === pattern.toLowerCase();
    if (!(pattern instanceof RegExp)) throw new ScriptHalt('Invalid name filter.');
    pattern.lastIndex = 0;
    return pattern.test(text);
  };
  const pause = () =>
    new Promise((resolve) => {
      if (signal.aborted) return resolve();
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, 250);
      signal.addEventListener('abort', finish, { once: true });
    });
  const check = (outcome, label) => {
    if (outcome?.status !== 'completed') stop(`${label}: ${outcome?.reason ?? 'unavailable'}.`);
    return outcome;
  };
  const inventory = {
    items() {
      const view = player.inventory().backpack;
      if (view.status !== 'known') stop('Backpack observation unavailable.');
      if (view.slots.some((item) => typeof item.name !== 'string'))
        stop('Backpack item names unavailable.');
      return view.slots;
    },
    find(name) {
      return inventory.items().find((item) => matches(name, item.name)) ?? null;
    },
    require(name, label = 'Required item') {
      return inventory.find(name) ?? stop(`${label} is required in the backpack.`);
    },
    count(name) {
      return inventory
        .items()
        .filter((item) => matches(name, item.name))
        .reduce((sum, item) => sum + item.count, 0);
    },
    full() {
      return inventory.items().length >= 28;
    },
    async useOn(source, target, label = 'Item-on-item') {
      if (typeof player.useInventoryOnInventory !== 'function')
        stop('Item-on-item action is unavailable in this script host.');
      return check(
        await player.useInventoryOnInventory(
          { slot: source.slot, item: source.item },
          { slot: target.slot, item: target.item },
          signal,
        ),
        label,
      );
    },
  };
  const dialogue = {
    continueAfterMessage(pattern, label = 'Dialogue continuation') {
      let cursor = 0;
      let pending = false;
      return async () => {
        const messages = player.messages(cursor);
        if (messages.status !== 'known' || messages.missed)
          stop('Game message observation unavailable.');
        for (const message of messages.messages) {
          cursor = message.seq;
          if (matches(pattern, message.text)) pending = true;
        }
        const view = player.dialogue();
        if (pending && view.status === 'known' && view.page?.canContinue) {
          check(await player.continueDialogue(signal), label);
          pending = false;
        }
      };
    },
    async select(name) {
      let view = player.dialogue();
      while (!signal.aborted && view.status === 'known' && view.page?.choices === 'incomplete') {
        await pause();
        view = player.dialogue();
      }
      if (signal.aborted) stop('Cancelled; no unobserved outcome was assumed.');
      const options =
        view.status === 'known' && Array.isArray(view.page?.choices)
          ? view.page.choices.filter((choice) => matches(name, choice.text))
          : [];
      if (options.length !== 1 || !Number.isSafeInteger(view.page?.page))
        stop('Dialogue option unavailable or ambiguous.');
      const choice = options[0];
      return check(
        await player.chooseDialogue(choice.number, signal, {
          page: view.page.page,
          text: choice.text,
        }),
        'Dialogue selection',
      );
    },
  };
  const wait = {
    async until(predicate, onWait = async () => {}) {
      while (!signal.aborted) {
        if (predicate()) return;
        await onWait();
        await pause();
      }
      stop('Cancelled; no unobserved outcome was assumed.');
    },
  };
  const world = {
    async interact(name, optionName, policy, label = 'Location interaction') {
      const skipped = new Set();
      let previous = null;
      while (!signal.aborted) {
        const view = player.nearbyLocations();
        const position = player.position();
        if (position.status === 'stale' || view.status === 'stale')
          stop('Location observation lost.');
        if (view.status !== 'known' || position.status !== 'known') {
          await pause();
          continue;
        }
        const candidates = view.locations.filter(
          (item) =>
            matches(name, item.name) &&
            item.options.some((option) => matches(optionName, option.label)),
        );
        const key = (item) => `${item.id}:${item.tile.x}:${item.tile.z}:${item.tile.level}`;
        const snapshot = JSON.stringify([position.tile, candidates.map(key).sort()]);
        if (snapshot !== previous) {
          skipped.clear();
          previous = snapshot;
        }
        const target = candidates.find((item) => !skipped.has(key(item)));
        if (!target) {
          await pause();
          continue;
        }
        const option = target.options.find((entry) => matches(optionName, entry.label));
        const outcome = await player.interact(target, option.number, signal, policy);
        if (outcome.status === 'completed') return outcome;
        if (!outcome.requestSent && outcome.reason === 'no-route-in-scene') {
          skipped.add(key(target));
          continue;
        }
        stop(`${label}: ${outcome.reason}.`);
      }
      stop('Cancelled; no unobserved outcome was assumed.');
    },
  };
  const helpers = Object.freeze({
    inventory: Object.freeze(inventory),
    dialogue: Object.freeze(dialogue),
    wait: Object.freeze(wait),
    world: Object.freeze(world),
    async run(work) {
      try {
        return await work();
      } catch (error) {
        if (error instanceof ScriptHalt) return { status: 'warning', message: error.message };
        throw error;
      }
    },
    check,
    halt: stop,
  });
  return Object.freeze({ ...player, helpers });
}
