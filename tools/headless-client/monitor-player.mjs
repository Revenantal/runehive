/** Converts client-visible evidence to monitor events without changing action outcomes. */
function evidenceEvent(item) {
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
        slot: item.slot,
        beforeItem: item.before.item ?? -1,
        beforeCount: item.before.count,
        afterItem: item.after.item ?? -1,
        afterCount: item.after.count,
      },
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
    ...(player.nearbyLocations && {
      nearbyLocations: (...args) => player.nearbyLocations(...args),
    }),
    ...(player.walkTo && {
      walkTo: async (destination, signal) => {
        notify('event', { type: 'movement', name: 'request', details: { ...destination } });
        const outcome = await player.walkTo(destination, signal);
        notify('event', {
          type: 'movement',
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
    ...(player.interact && {
      interact: async (location, option, signal) => {
        notify('event', {
          type: 'interaction',
          name: 'request',
          details: { option, target: location.name, x: location.tile.x, z: location.tile.z },
        });
        const outcome = await player.interact(location, option, signal);
        for (const item of outcome.evidence) {
          const event = evidenceEvent(item);
          if (event) notify('event', event);
        }
        notify('event', {
          type: 'interaction',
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
