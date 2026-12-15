/** Requests one observed Use-quickly option from a nearby bank booth. */
export async function run(player, signal) {
  const stop = (reason) => ({ status: 'warning', message: `Open bank stopped: ${reason}` });
  if (signal.aborted) return stop('cancelled');
  const initial = player.containers();
  if (initial.status === 'known' && initial.interfaceId === 5292)
    return { status: 'success', message: 'Bank already observed open.' };
  const view = player.nearbyLocations();
  if (view.status !== 'known') return stop('nearby locations unavailable');
  const booth = view.locations.find(
    (location) =>
      location.name?.toLowerCase() === 'bank booth' &&
      location.options.some((option) => option.label.toLowerCase() === 'use-quickly'),
  );
  if (!booth) return stop('no observed bank booth with Use-quickly option');
  const option = booth.options.find((entry) => entry.label.toLowerCase() === 'use-quickly');
  const result = await player.interact(
    booth,
    option.number,
    AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    { until: 'main-interface-changed' },
  );
  if (result.status !== 'completed')
    return stop(
      `interaction ${result.status}; sent ${result.requestSent}; inspect before continuing`,
    );
  const bank = player.containers();
  if (bank.status !== 'known' || bank.interfaceId !== 5292)
    return stop('interface changed but bank not observed');
  return {
    status: 'success',
    message: 'Bank interface observed open after one booth interaction.',
  };
}
