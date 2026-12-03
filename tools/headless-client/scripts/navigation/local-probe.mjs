/** Attempts a short local journey without retrying an uncertain action. */
export async function run(player, signal) {
  const position = player.position();
  if (position.status !== 'known') return { status: 'warning', message: 'Position unavailable' };
  if (typeof player.navigateTo !== 'function')
    return { status: 'warning', message: 'Local navigation unavailable' };
  const start = position.tile;
  for (const [dx, dz] of [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ]) {
    if (signal.aborted) return { status: 'warning', message: 'Probe cancelled' };
    const destination = { x: start.x + dx, z: start.z + dz, level: start.level };
    const outcome = await player.navigateTo(
      destination,
      AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    );
    if (outcome.status === 'completed') return { message: 'Local navigation arrived' };
    if (outcome.reason !== 'no-route-in-observed-scene')
      return {
        status: 'warning',
        message: `Local navigation ${outcome.status}: ${outcome.reason}`,
      };
  }
  return { status: 'warning', message: 'No observed adjacent route' };
}
