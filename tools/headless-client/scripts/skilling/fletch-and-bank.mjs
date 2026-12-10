const defaultTarget = 1000;
const shaftsChoice = /^(?:\\n|\s)*15 Arrow Shafts(?:\\n|\s)*$/i;

/** Gathers and fletches shafts, deposits only those shafts, and repeats until stopped. */
export async function run(player, signal, target = defaultTarget) {
  const { inventory, world, halt, check, run: safely } = player.helpers;
  // These two interface identities are from the pinned revision's skill level-up interfaces.
  const levelUpInterfaces = new Set([4272, 6231]);
  /** Finds matching ordinary items and refuses missing certificate evidence. */
  function unnoted(name) {
    const matches = inventory
      .items()
      .filter((item) => item.name.toLowerCase() === name.toLowerCase());
    if (matches.some((item) => item.noted === null || item.noted === undefined))
      halt(`Certificate status unavailable for ${name}.`);
    return matches.filter((item) => item.noted === false);
  }
  /** Counts only observed non-certificate items. */
  function count(name) {
    return unnoted(name).reduce((sum, item) => sum + item.count, 0);
  }
  /** Continues an identified level-up page with host-side identity revalidation. */
  async function continueLevelUp(guard) {
    const view = player.dialogue();
    const page = view.status === 'known' ? view.page : null;
    if (!page?.canContinue) return;
    if (
      !levelUpInterfaces.has(page.interfaceId) ||
      page.speaker.kind !== 'none' ||
      page.choices !== null
    )
      halt('Possible interruption needs review; no dialogue was dismissed.');
    check(
      await player.continueDialogue(signal, {
        page: page.page,
        interfaceId: page.interfaceId,
        speaker: 'none',
        choices: null,
        ...guard,
      }),
      'Level-up continuation',
    );
  }

  return safely(async () => {
    if (!Number.isSafeInteger(target) || target < 1) halt('Invalid arrow shaft target.');
    const baseline = player.messages(0);
    if (baseline.status !== 'known' || baseline.missed) halt('Game message evidence unavailable.');
    if (baseline.messages.some((message) => message.text === 'Oh dear you are dead!'))
      halt('Death observed; stopping for review.');
    let messageCursor = baseline.messages.at(-1)?.seq ?? 0;
    /** Stops on a newly observed death or lost message evidence. */
    function checkDeath() {
      const view = player.messages(messageCursor);
      if (view.status !== 'known' || view.missed) halt('Game message evidence lost.');
      for (const message of view.messages) {
        messageCursor = message.seq;
        if (message.text === 'Oh dear you are dead!') halt('Death observed; stopping for review.');
      }
      return { messageAfter: messageCursor };
    }
    /** Rechecks both death evidence and the observed usable-tool prerequisite. */
    function checkAxe() {
      checkDeath();
      const worn = player.inventory().worn;
      if (!worn || worn.status !== 'known') halt('Worn equipment observation unavailable.');
      const axes = [
        ...inventory.items().map((item) => ({ ...item, component: 3214 })),
        ...worn.slots.map((item) => ({ ...item, component: 1688 })),
      ];
      const axe = axes.find(
        (item) =>
          item.noted === false && typeof item.name === 'string' && /(?:^| )axe$/i.test(item.name),
      );
      if (!axe) halt('A woodcutting axe is required.');
      return {
        messageAfter: messageCursor,
        item: { component: axe.component, slot: axe.slot, item: axe.item },
      };
    }
    while (!signal.aborted) {
      checkDeath();
      await continueLevelUp(checkDeath());
      checkDeath();
      const shafts = count('Arrow shaft');
      if (shafts >= target) {
        const stack = unnoted('Arrow shaft')[0];
        if (stack.count !== shafts) halt('Arrow shafts are not in one observed stack.');
        await world.interact(
          'Bank booth',
          'Use-quickly',
          { until: 'main-interface-changed' },
          'Bank opening',
          checkDeath,
        );
        const view = player.containers();
        const side = view.containers.find(
          (container) =>
            container.component === 2006 &&
            container.slots.some((slot) => slot.item === stack.item && slot.slot === stack.slot),
        );
        const deposit = side?.options.find(
          (option) => option.label.toLowerCase() === 'deposit all',
        );
        if (view.status !== 'known' || !side || !deposit)
          halt('Observed shaft deposit unavailable.');
        checkDeath();
        check(
          await player.interactContainer(
            {
              component: side.component,
              slot: stack.slot,
              item: stack.item,
              option: deposit.number,
            },
            signal,
            checkDeath(),
          ),
          'Shaft deposit',
        );
        if (count('Arrow shaft') !== 0) halt('Shaft deposit was not verified.');
        continue;
      }

      const knife = unnoted('Knife')[0];
      if (!knife) halt('A knife is required in the backpack.');
      const logs = unnoted('Logs')[0];
      if (!logs) {
        if (inventory.full()) halt('Backpack is full; cannot gather logs.');
        checkAxe();
        // A normal tree interaction closes the bank as part of the world action; no explicit
        // queued modal-close request is needed. A sent but uncertain interaction still stops.
        await world.interact(
          'Tree',
          'Chop down',
          { until: 'location-changed', continueLevelUp: 'woodcutting' },
          'Tree interaction',
          checkAxe,
        );
        // The target has changed, so this is no longer a healthy ongoing chop. Give delayed
        // inventory packets time to arrive, then report uncertainty rather than replaying.
        for (let attempt = 0; attempt < 20 && !unnoted('Logs')[0]; attempt++) {
          checkDeath();
          await continueLevelUp(checkDeath());
          checkDeath();
          if (signal.aborted) halt('Cancelled; no unobserved outcome was assumed.');
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        if (!unnoted('Logs')[0]) halt('Tree changed but no log was observed.');
        continue;
      }

      const logsBefore = count('Logs');
      await inventory.useOn(knife, logs, 'Knife-on-logs', checkDeath());
      // The first interface update can precede the populated choice page.
      let choiceSeen = false;
      for (let attempt = 0; attempt < 40; attempt++) {
        checkDeath();
        await continueLevelUp(checkDeath());
        checkDeath();
        const view = player.dialogue();
        if (
          view.status === 'known' &&
          Array.isArray(view.page?.choices) &&
          view.page.choices.some((choice) => shaftsChoice.test(choice.text))
        ) {
          choiceSeen = true;
          break;
        }
        if (signal.aborted) halt('Cancelled; no unobserved outcome was assumed.');
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (!choiceSeen) halt('Fletching choice was not observed.');
      const current = player.dialogue();
      const choices =
        current.status === 'known' && Array.isArray(current.page?.choices)
          ? current.page.choices.filter((choice) => shaftsChoice.test(choice.text))
          : [];
      if (choices.length !== 1 || !Number.isSafeInteger(current.page?.page))
        halt('Fletching choice changed or is ambiguous.');
      checkDeath();
      check(
        await player.chooseDialogue(choices[0].number, signal, {
          page: current.page.page,
          text: choices[0].text,
          ...checkDeath(),
        }),
        'Fletching choice',
      );
      while (!signal.aborted) {
        checkDeath();
        await continueLevelUp(checkDeath());
        checkDeath();
        if (count('Arrow shaft') > shafts && count('Logs') < logsBefore) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    return { status: 'warning', message: 'Cancelled; no unobserved outcome was assumed.' };
  });
}
