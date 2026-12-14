const bankInterface = 5292;
const bankGrid = 5382;
const maxScroll = 4096;
const step = 32;

/** Rechecks an occupied lower bank slot using only observations and local scrolling. */
export async function run(player, signal) {
  const stop = (reason) => ({ status: 'warning', message: `Bank row probe stopped: ${reason}` });
  /** Captures only the identity and quantity of each observed inventory item. */
  function inventory() {
    const view = player.inventory();
    if (view.backpack.status !== 'known' || view.worn.status !== 'known') return null;
    const slots = (container) =>
      container.slots.map(({ slot, item, count }) => ({ slot, item, count }));
    return { backpack: slots(view.backpack), worn: slots(view.worn) };
  }
  try {
    const initialInventory = inventory();
    if (!initialInventory) return stop('inventory unavailable');
    const initial = player.containers();
    const grid = initial.containers?.find((entry) => entry.component === bankGrid);
    if (initial.status !== 'known' || initial.interfaceId !== bankInterface || !grid?.scroll)
      return stop('open bank grid unavailable');
    const { limit } = grid.scroll;
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > maxScroll)
      return stop('unsafe scroll limit');
    const revision = initial.revision;
    const observed = new Map();
    /** Rechecks the same bank and inventory, recording only currently clickable slots. */
    function snapshot(offset) {
      const view = player.containers();
      const current = view.containers?.find((entry) => entry.component === bankGrid);
      const currentInventory = inventory();
      if (
        signal.aborted ||
        view.status !== 'known' ||
        view.interfaceId !== bankInterface ||
        view.revision !== revision ||
        !current?.scroll ||
        current.scroll.offset !== offset ||
        current.scroll.limit !== limit ||
        JSON.stringify(currentInventory) !== JSON.stringify(initialInventory)
      )
        throw new Error('bank or inventory changed');
      for (const slot of current.slots) {
        const prior = observed.get(slot.slot);
        if (prior && (prior.item !== slot.item || prior.count !== slot.count))
          throw new Error('observed bank slot changed');
        observed.set(slot.slot, slot);
      }
      return current.slots;
    }
    /** Moves only the client's local scroll position and checks the resulting view. */
    async function scroll(offset) {
      if (signal.aborted) throw new Error('cancelled');
      if ((await player.scrollContainer(bankGrid, offset)) !== offset)
        throw new Error('scroll refused');
      return snapshot(offset);
    }
    const top = await scroll(0);
    const topSlots = new Set(top.map((slot) => slot.slot));
    let target = null;
    let targetOffset = 0;
    for (let offset = Math.min(step, limit); offset > 0; offset = Math.min(offset + step, limit)) {
      const slots = await scroll(offset);
      target = slots.find((slot) => slot.slot >= 48 && !topSlots.has(slot.slot));
      if (target) {
        targetOffset = offset;
        break;
      }
      if (offset === limit) break;
    }
    if (!target) return stop('no occupied lower row observed within the scroll limit');
    const topAgain = await scroll(0);
    if (topAgain.some((slot) => slot.slot === target.slot))
      return stop('target unexpectedly visible at top');
    const again = await scroll(targetOffset);
    if (
      !again.some(
        (slot) =>
          slot.slot === target.slot && slot.item === target.item && slot.count === target.count,
      )
    )
      return stop('target identity or visibility not verified');
    if (![target.slot, target.item, target.count].every(Number.isSafeInteger))
      return stop('invalid target identity');
    return {
      status: 'success',
      message: `API-only: slot ${target.slot}, item ${target.item}, count ${target.count}, offset ${targetOffset}; top/lower rechecked, inventory unchanged.`,
    };
  } catch {
    return stop('observation changed, scroll refused, cancelled, or unavailable');
  }
}
