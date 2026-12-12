/** Adds the client's item name to event details when it is known. */
function nameDetail(key, labels, id) {
  const name = labels && id !== null ? labels.itemName(id) : null;
  return name ? { [key]: name } : {};
}

/** Converts client-visible evidence to host-observed monitor events; the cause is not attributed. */
export function evidenceEvent(item, labels = null) {
  if (item.kind === 'message')
    return { type: 'message', name: 'game-message', details: { text: item.text } };
  if (item.kind === 'experience')
    return {
      type: 'experience',
      name: 'changed',
      details: { skill: item.skill, before: item.before, after: item.after },
    };
  if (item.kind === 'inventory')
    return {
      type: 'inventory',
      name: 'slot-changed',
      details: {
        component: item.component,
        ...(labels && { container: labels.container(item.component) }),
        slot: item.slot,
        beforeItem: item.before.item ?? -1,
        ...nameDetail('beforeName', labels, item.before.item),
        beforeCount: item.before.count,
        afterItem: item.after.item ?? -1,
        ...nameDetail('afterName', labels, item.after.item),
        afterCount: item.after.count,
      },
    };
  if (item.kind === 'level-changed')
    return {
      type: 'interaction',
      name: 'level-changed',
      details: { before: item.before, after: item.after },
    };
  if (item.kind === 'location-changed')
    return {
      type: 'interaction',
      name: 'target-changed',
      details: { before: item.before, after: item.after ?? -1 },
    };
  return null;
}

/** Observes existing player calls for the human monitor, without expanding player capabilities. */
export function monitorPlayer(player, notify) {
  return Object.freeze({
    position: (...args) => player.position(...args),
    inventory: () => player.inventory(),
    skills: () => player.skills(),
    ...(player.levelChanges && { levelChanges: (after) => player.levelChanges(after) }),
    ...(player.runEnergy && { runEnergy: () => player.runEnergy() }),
    ...(player.runMode && { runMode: () => player.runMode() }),
    messages: (after) => player.messages(after),
    publicChat: (after) => player.publicChat(after),
    ...(player.isIdle && { isIdle: () => player.isIdle() }),
    ...(player.localHitmarks && { localHitmarks: (after) => player.localHitmarks(after) }),
    ...(player.localAnimation && { localAnimation: () => player.localAnimation() }),
    npcs: () => player.npcs(),
    groundItems: () => player.groundItems(),
    interfaces: () => player.interfaces(),
    mainInterface: () => player.mainInterface(),
    dialogue: () => player.dialogue(),
    ...(player.nearbyLocations && {
      nearbyLocations: (...args) => player.nearbyLocations(...args),
    }),
    ...(player.nearbyObjects && {
      nearbyObjects: (...args) => player.nearbyObjects(...args),
    }),
    ...(player.say && {
      say: async (text, signal) => {
        const outcome = await player.say(text, signal);
        // The viewer's graphical client shows a person's own message locally; a bot's must be shown for it.
        if (outcome.status === 'sent') notify('echoChat', text);
        notify('event', {
          type: 'message',
          source: 'script',
          name: 'say',
          details: {
            status: outcome.status,
            reason: outcome.reason,
            text: String(text).slice(0, 80),
          },
          level: outcome.status === 'sent' ? 'success' : 'warning',
        });
        return outcome;
      },
    }),
    ...(player.walkTo && {
      walkTo: async (destination, signal) => {
        notify('event', {
          type: 'movement',
          source: 'script',
          name: 'request',
          details: { ...destination },
        });
        const outcome = await player.walkTo(destination, signal);
        notify('event', {
          type: 'movement',
          source: 'script',
          name: 'outcome',
          details: {
            status: outcome.status,
            reason: outcome.reason,
            requestSent: outcome.requestSent,
          },
          level: outcome.status === 'completed' ? 'success' : 'warning',
        });
        return outcome;
      },
    }),
    ...(player.interactNpc && {
      interactNpc: (target, option, signal, policy) =>
        observeDialogueAction(notify, 'npc-option', { option, npc: target?.index }, () =>
          player.interactNpc(target, option, signal, policy),
        ),
      continueDialogue: (signal, expected) =>
        observeDialogueAction(notify, 'dialogue-continue', {}, () =>
          player.continueDialogue(signal, expected),
        ),
      chooseDialogue: (number, signal, expected) =>
        observeDialogueAction(notify, 'dialogue-choice', { choice: number }, () =>
          player.chooseDialogue(number, signal, expected),
        ),
    }),
    ...(player.setRunMode && {
      setRunMode: (mode, signal) =>
        observeDialogueAction(notify, 'run-mode', { mode }, () => player.setRunMode(mode, signal)),
    }),
    ...(player.setBankMode && {
      setBankMode: (mode, signal) =>
        observeDialogueAction(notify, 'bank-mode', { mode }, () =>
          player.setBankMode(mode, signal),
        ),
    }),
    ...(player.containers && { containers: () => player.containers() }),
    ...(player.scrollContainer && {
      scrollContainer: (component, offset) => player.scrollContainer(component, offset),
    }),
    ...(player.interactContainer && {
      interactContainer: (target, signal, guard) =>
        observeDialogueAction(
          notify,
          'container-option',
          { component: target?.component, slot: target?.slot, option: target?.option },
          () => player.interactContainer(target, signal, guard),
        ),
    }),
    ...(player.withdrawX && {
      withdrawX: (target, count, signal, guard) =>
        observeDialogueAction(
          notify,
          'withdraw-x',
          { component: target?.component, slot: target?.slot, count },
          () => player.withdrawX(target, count, signal, guard),
        ),
    }),
    ...(player.pressMainButton && {
      pressMainButton: (target, signal) =>
        observeDialogueAction(notify, 'main-button', { component: target?.component }, () =>
          player.pressMainButton(target, signal),
        ),
    }),
    ...(player.interactInventory && {
      interactInventory: (target, signal) =>
        observeDialogueAction(
          notify,
          'inventory-option',
          { item: target?.item, slot: target?.slot, option: target?.option },
          () => player.interactInventory(target, signal),
        ),
    }),
    ...(player.useInventoryOnInventory && {
      useInventoryOnInventory: (source, target, signal, guard) =>
        observeDialogueAction(
          notify,
          'inventory-use',
          {
            sourceItem: source?.item,
            sourceSlot: source?.slot,
            targetItem: target?.item,
            targetSlot: target?.slot,
          },
          () => player.useInventoryOnInventory(source, target, signal, guard),
        ),
    }),
    ...(player.interact && {
      interact: async (location, option, signal, policy) => {
        notify('event', {
          type: 'interaction',
          source: 'script',
          name: 'request',
          details: {
            option,
            target: location.name ?? location.item,
            kind: location.kind ?? 'location',
            x: location.tile.x,
            z: location.tile.z,
          },
        });
        const outcome = await player.interact(location, option, signal, policy);
        // Messages, experience and slot changes are published live by the host's evidence drain.
        for (const item of outcome.evidence) {
          if (item.kind === 'location-changed' || item.kind === 'level-changed')
            notify('event', evidenceEvent(item));
        }
        notify('event', {
          type: 'interaction',
          source: 'script',
          name: 'outcome',
          details: {
            status: outcome.status,
            reason: outcome.reason,
            requestSent: outcome.requestSent,
          },
          level: outcome.status === 'completed' ? 'success' : 'warning',
        });
        return outcome;
      },
    }),
  });
}

/** Publishes a script's NPC or dialogue request and its observed outcome to the monitor. */
async function observeDialogueAction(notify, name, details, perform) {
  notify('event', { type: 'interaction', source: 'script', name: `${name}-request`, details });
  const outcome = await perform();
  notify('event', {
    type: 'interaction',
    source: 'script',
    name: `${name}-outcome`,
    details: {
      status: outcome.status,
      reason: outcome.reason,
      requestSent: outcome.requestSent,
    },
    level: outcome.status === 'completed' ? 'success' : 'warning',
  });
  return outcome;
}
