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
    const grid = bank.containers?.find((entry) => entry.component === 5382);
    const option = grid?.options.find((entry) => entry.label.toLowerCase() === 'withdraw-x');
    const target = grid?.slots.find(
      (entry) =>
        Number.isSafeInteger(entry.count) &&
        entry.count > amount &&
        !before.backpack.slots.some((item) => item.item === entry.item),
    );
    if (!option || !target) return stop('no eligible observed stack or Withdraw-X option');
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
