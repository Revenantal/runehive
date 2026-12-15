const amount = 2;

/** Makes at most one withdrawal and reports observations without restoring or retrying it. */
export async function run(player, signal) {
  const stop = (reason) => ({ status: 'warning', message: `Withdraw-X probe stopped: ${reason}` });
  try {
    if (signal.aborted) return stop('cancelled before request');
    const before = player.inventory();
    const bank = player.containers();
    if (
      before.backpack.status !== 'known' ||
      before.worn.status !== 'known' ||
      before.backpack.slots.length > 26 ||
      bank.status !== 'known' ||
      bank.interfaceId !== 5292
    )
      return stop('known inventory, two free slots and open bank required');
    let grid = bank.containers?.find((entry) => entry.component === 5382);
    const option = grid?.options.find((entry) =>
      ['withdraw x', 'withdraw-x'].includes(entry.label.toLowerCase()),
    );
    if (
      !option ||
      !grid?.scroll ||
      !Number.isSafeInteger(grid.scroll.limit) ||
      grid.scroll.limit > 4096 ||
      grid.scroll.limit < 0
    )
      return stop(
        `Withdraw-X option or safe bank scroll unavailable; options ${(grid?.options ?? []).map((entry) => entry.label).join(', ')}; scroll ${JSON.stringify(grid?.scroll ?? null)}`,
      );
    const limit = grid.scroll.limit;
    let target;
    for (let offset = 0; ; offset = Math.min(offset + 32, limit)) {
      if (signal.aborted) return stop('cancelled before request');
      if ((await player.scrollContainer(5382, offset)) !== offset)
        return stop('bank scroll refused');
      const view = player.containers();
      grid = view.containers?.find((entry) => entry.component === 5382);
      if (
        view.status !== 'known' ||
        view.interfaceId !== 5292 ||
        view.revision !== bank.revision ||
        grid?.scroll?.offset !== offset ||
        grid.scroll.limit !== limit ||
        JSON.stringify(player.inventory()) !== JSON.stringify(before)
      )
        return stop('bank or inventory changed during scan');
      target = grid.slots.find(
        (entry) =>
          Number.isSafeInteger(entry.count) &&
          entry.count > amount &&
          !before.backpack.slots.some((item) => item.item === entry.item),
      );
      if (target || offset === limit) break;
    }
    if (!target) return stop('no eligible observed stack within scroll limit');
    if (signal.aborted) return stop('cancelled before request');
    const outcome = await player.withdrawX(
      { component: 5382, slot: target.slot, item: target.item, option: option.number },
      amount,
      signal,
    );
    if (outcome.status !== 'completed')
      return stop(
        `request ${outcome.status}; sent ${outcome.requestSent}; inspect before continuing`,
      );
    let after;
    let finalBank;
    let finalTarget;
    for (let attempt = 0; attempt < 20; attempt++) {
      if (signal.aborted) return stop('cancelled after request; inspect');
      after = player.inventory();
      finalBank = player.containers();
      finalTarget = finalBank.containers
        ?.find((entry) => entry.component === 5382)
        ?.slots.find((entry) => entry.slot === target.slot);
      if (
        after.backpack.status === 'known' &&
        after.backpack.slots
          .filter((entry) => entry.item === target.item)
          .reduce((sum, entry) => sum + entry.count, 0) === amount &&
        finalTarget?.item === target.item &&
        finalTarget.count === target.count - amount
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (
      after.backpack.status !== 'known' ||
      after.worn.status !== 'known' ||
      finalBank.status !== 'known' ||
      finalBank.interfaceId !== 5292 ||
      JSON.stringify(after.worn.slots) !== JSON.stringify(before.worn.slots) ||
      !before.backpack.slots.every((old) =>
        after.backpack.slots.some(
          (entry) =>
            entry.slot === old.slot && entry.item === old.item && entry.count === old.count,
        ),
      ) ||
      after.backpack.slots.some(
        (entry) =>
          !before.backpack.slots.some((old) => old.slot === entry.slot) &&
          entry.item !== target.item,
      ) ||
      after.backpack.slots
        .filter((entry) => entry.item === target.item)
        .reduce((sum, entry) => sum + entry.count, 0) !== amount ||
      finalTarget?.item !== target.item ||
      finalTarget.count !== target.count - amount
    )
      return stop('completed action but exact before/after observations unavailable; inspect');
    return {
      status: 'success',
      message: `API-only: requested ${amount}, bank slot ${target.slot} item ${target.item} changed ${target.count} to ${finalTarget.count}; backpack gained ${amount}; other backpack and worn slots unchanged. Attribution is not proof.`,
    };
  } catch {
    return stop('observation or action unavailable; inspect before continuing');
  }
}
