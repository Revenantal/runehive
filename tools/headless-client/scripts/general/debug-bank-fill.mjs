// Internal grant names for the explicitly enabled development operation.
const batches = [
  [
    'bronze_axe',
    'bronze_sword',
    'bronze_dagger',
    'bronze_full_helm',
    'bronze_med_helm',
    'bronze_sq_shield',
    'bronze_kiteshield',
    'bronze_chainbody',
    'bronze_platebody',
    'bronze_platelegs',
    'bronze_plateskirt',
  ],
  [
    'iron_axe',
    'iron_sword',
    'iron_dagger',
    'iron_full_helm',
    'iron_med_helm',
    'iron_sq_shield',
    'iron_kiteshield',
    'iron_chainbody',
    'iron_platebody',
    'iron_platelegs',
    'iron_plateskirt',
  ],
  [
    'steel_axe',
    'steel_sword',
    'steel_dagger',
    'steel_full_helm',
    'steel_med_helm',
    'steel_sq_shield',
    'steel_kiteshield',
    'steel_chainbody',
    'steel_platebody',
    'steel_platelegs',
    'steel_plateskirt',
  ],
  [
    'black_axe',
    'black_sword',
    'black_dagger',
    'black_full_helm',
    'black_med_helm',
    'black_sq_shield',
    'black_kiteshield',
    'black_chainbody',
    'black_platebody',
    'black_platelegs',
    'black_plateskirt',
  ],
  [
    'mithril_axe',
    'mithril_sword',
    'mithril_dagger',
    'mithril_full_helm',
    'mithril_med_helm',
    'mithril_sq_shield',
    'mithril_kiteshield',
    'mithril_chainbody',
    'mithril_platebody',
    'mithril_platelegs',
    'mithril_plateskirt',
  ],
];

/** Processes deterministic batches via dev grants, depositing only newly observed backpack slots. */
export async function run(player, signal) {
  let deposited = 0;
  let current = 'none';
  let phase = 'not started';
  const stop = (reason) => ({
    status: 'warning',
    message: `Debug bank fill stopped: ${reason}; verified deposits ${deposited}/55; item ${current}; ${phase}.`,
  });
  /** Reads only the identities needed to protect existing backpack slots. */
  function backpack() {
    const view = player.inventory().backpack;
    if (view.status !== 'known') throw new Error('backpack unavailable');
    return view.slots.map(({ slot, item, count, name }) => ({ slot, item, count, name }));
  }
  /** Requires all original slots to remain exactly as observed. */
  function unchanged(original, current) {
    return original.every((entry) =>
      current.some((item) =>
        ['slot', 'item', 'count', 'name'].every((key) => item[key] === entry[key]),
      ),
    );
  }
  /** Allows inventory packets time to arrive without retrying a grant. */
  async function pause() {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  try {
    if (typeof player.devGive !== 'function') return stop('start the host with --dev-grants');
    const original = backpack();
    const bank = player.containers();
    if (bank.status !== 'known' || bank.interfaceId !== 5292) return stop('open bank required');
    for (const batch of batches) {
      for (const grantName of batch) {
        current = grantName;
        phase = 'not requested';
        if (signal.aborted) return stop('cancelled');
        const before = backpack();
        if (
          !unchanged(original, before) ||
          before.length !== original.length ||
          before.length >= 28
        )
          return stop('backpack changed or is full');
        phase = 'grant in flight';
        const outcome = await player.devGive(grantName, 1, signal);
        if (outcome?.status !== 'observed') return stop('grant outcome unknown; review inventory');
        phase = 'grant observed';
        let added;
        for (let attempt = 0; attempt < 20; attempt++) {
          if (signal.aborted) return stop('cancelled after grant');
          const current = backpack();
          if (!unchanged(original, current)) return stop('existing backpack changed after grant');
          const fresh = current.filter((entry) => !original.some((old) => old.slot === entry.slot));
          if (fresh.length) {
            if (fresh.length !== 1 || fresh[0].count !== 1 || fresh[0].item !== outcome.item)
              return stop('new item was ambiguous');
            added = fresh[0];
            break;
          }
          await pause();
        }
        if (!added) return stop('granted item not observed');
        const view = player.containers();
        const side = view.containers?.find((entry) => entry.component === 2006);
        const slot = side?.slots.find(
          (entry) =>
            entry.slot === added.slot && entry.item === added.item && entry.count === added.count,
        );
        const option = side?.options.find(
          (entry) => typeof entry.label === 'string' && entry.label.toLowerCase() === 'deposit all',
        );
        if (view.status !== 'known' || view.interfaceId !== 5292 || !slot || !option)
          return stop('observed deposit unavailable');
        const now = backpack();
        if (
          !unchanged(original, now) ||
          now.length !== original.length + 1 ||
          !now.some(
            (entry) =>
              entry.slot === added.slot && entry.item === added.item && entry.count === added.count,
          )
        )
          return stop('backpack changed before deposit');
        if (signal.aborted) return stop('cancelled before deposit');
        phase = 'deposit in flight';
        const result = await player.interactContainer(
          { component: 2006, slot: added.slot, item: added.item, option: option.number },
          signal,
        );
        if (result?.status !== 'completed')
          return stop('deposit outcome unknown; review inventory');
        phase = 'deposit completed, disappearance unverified';
        const after = backpack();
        if (!unchanged(original, after) || after.length !== original.length)
          return stop('deposit disappearance not verified');
        deposited++;
        phase = 'deposit disappearance verified';
        if (signal.aborted) return stop('cancelled');
      }
    }
    return {
      status: 'success',
      message: `Verified deposits ${deposited}/55; existing bank stacks may merge. Bank coverage and capacity were not checked.`,
    };
  } catch {
    return stop('observation or action unavailable; review before retrying');
  }
}
