/** A deliberate script stop that preserves the observed reason rather than retrying an action. */
export class ScriptHalt extends Error {}

/** Adds optional, ordinary-player convenience helpers without replacing the underlying primitives. */
export function withScriptHelpers(player, signal) {
  const stop = (message) => {
    throw new ScriptHalt(message);
  };
  const matches = (pattern, text, options = {}) => {
    if (typeof text !== 'string') return false;
    if (typeof pattern === 'string') {
      const expected = pattern.toLowerCase();
      const actual = text.toLowerCase();
      return options.contains === true ? actual.includes(expected) : actual === expected;
    }
    if (!(pattern instanceof RegExp) || options.contains === true)
      throw new ScriptHalt('Invalid name filter.');
    pattern.lastIndex = 0;
    return pattern.test(text);
  };
  const checkInterruption = () => {
    if (typeof player.dialogue !== 'function') return;
    const view = player.dialogue();
    if (view.status === 'known' && view.page?.canContinue)
      stop('Possible interruption needs review; no dialogue was dismissed.');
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
    find(name, options) {
      return inventory.items().find((item) => matches(name, item.name, options)) ?? null;
    },
    require(name, label = 'Required item', options) {
      return inventory.find(name, options) ?? stop(`${label} is required in the backpack.`);
    },
    count(name, options) {
      return inventory
        .items()
        .filter((item) => matches(name, item.name, options))
        .reduce((sum, item) => sum + item.count, 0);
    },
    full() {
      return inventory.items().length >= 28;
    },
    async useOn(source, target, label = 'Item-on-item', guard) {
      checkInterruption();
      if (typeof player.useInventoryOnInventory !== 'function')
        stop('Item-on-item action is unavailable in this script host.');
      return check(
        await player.useInventoryOnInventory(
          { slot: source.slot, item: source.item },
          { slot: target.slot, item: target.item },
          signal,
          ...(guard ? [guard] : []),
        ),
        label,
      );
    },
  };
  const dialogue = {
    async select(name, options) {
      checkInterruption();
      let view = player.dialogue();
      while (!signal.aborted && view.status === 'known' && view.page?.choices === 'incomplete') {
        await pause();
        checkInterruption();
        view = player.dialogue();
      }
      if (signal.aborted) stop('Cancelled; no unobserved outcome was assumed.');
      const choices =
        view.status === 'known' && Array.isArray(view.page?.choices)
          ? view.page.choices.filter((choice) => matches(name, choice.text, options))
          : [];
      if (choices.length !== 1 || !Number.isSafeInteger(view.page?.page))
        stop('Dialogue option unavailable or ambiguous.');
      const choice = choices[0];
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
        checkInterruption();
        if (predicate()) return;
        await onWait();
        await pause();
      }
      stop('Cancelled; no unobserved outcome was assumed.');
    },
  };
  const world = {
    async interact(name, optionName, policy, label = 'Location interaction', preflight) {
      const skipped = new Set();
      let previous = null;
      let staleRetries = 0;
      while (!signal.aborted) {
        checkInterruption();
        preflight?.();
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
        const guard = preflight?.();
        // A host-managed approach can wait and retry without returning here; disable it whenever
        // the caller requires a fresh preflight immediately before the location request.
        const requestPolicy = preflight
          ? { ...policy, approach: false, ...(guard ? { guard } : {}) }
          : policy;
        const outcome = await player.interact(target, option.number, signal, requestPolicy);
        if (outcome.status === 'completed') return outcome;
        if (!outcome.requestSent && outcome.reason === 'no-route-in-scene') {
          skipped.add(key(target));
          continue;
        }
        // Nothing was sent: the target changed or the scene was briefly unavailable. Look again,
        // within a bound, rather than halting; a sent request is never retried here.
        if (
          outcome.requestSent === false &&
          [
            'location-or-option-unavailable',
            'state-changed-before-request',
            'scene-or-position-unavailable',
          ].includes(outcome.reason) &&
          ++staleRetries <= 20
        ) {
          await pause();
          continue;
        }
        stop(`${label}: ${outcome.reason}.`);
      }
      stop('Cancelled; no unobserved outcome was assumed.');
    },
  };
  const running = {
    /**
     * Turns running on once the displayed energy reaches `threshold`, and then leaves it alone: it
     * never turns running off, because the server switches back to walking at depletion. Call it
     * between actions; the button clears the character's pending action. A request refused before
     * sending is reported as skipped; a sent request without confirmation halts the script.
     */
    async enableAt(threshold) {
      if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 100)
        stop('Run threshold must be a whole percentage from 1 to 100.');
      if (typeof player.setRunMode !== 'function')
        stop('Run control is unavailable in this script host.');
      checkInterruption();
      const mode = player.runMode();
      const energy = player.runEnergy();
      if (mode.status !== 'known' || energy.status !== 'known')
        return { status: 'skipped', reason: 'run-state-unavailable' };
      if (mode.mode === 'run') return { status: 'skipped', reason: 'already-running' };
      if (energy.percent < threshold) return { status: 'skipped', reason: 'below-threshold' };
      const outcome = await player.setRunMode('run', signal);
      if (outcome.status === 'completed') return outcome;
      if (outcome.requestSent === false) return { status: 'skipped', reason: outcome.reason };
      return stop(`Run request: ${outcome.reason}.`);
    },
  };
  const helpers = Object.freeze({
    running: Object.freeze(running),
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
