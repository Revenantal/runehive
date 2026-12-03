/** Attempts one nearby zone-boundary crossing without retries or exploratory search. */
export async function run(player, signal) {
  const position = player.position();
  if (position.status !== 'known' || typeof player.navigateTo !== 'function')
    return { status: 'warning', message: 'Position or local navigation unavailable' };
  const start = position.tile;
  const west = Math.floor(start.x / 8) * 8 - 1;
  const east = west + 9;
  const south = Math.floor(start.z / 8) * 8 - 1;
  const north = south + 9;
  const options = [
    { x: east, z: start.z, level: start.level },
    { x: west, z: start.z, level: start.level },
    { x: start.x, z: north, level: start.level },
    { x: start.x, z: south, level: start.level },
  ]
    .filter((point) => point.x >= 0 && point.x <= 16383 && point.z >= 0 && point.z <= 16383)
    .sort(
      (a, b) =>
        Math.abs(a.x - start.x) +
        Math.abs(a.z - start.z) -
        Math.abs(b.x - start.x) -
        Math.abs(b.z - start.z),
    );
  const target = options[0];
  if (!target || Math.abs(target.x - start.x) + Math.abs(target.z - start.z) > 3)
    return { status: 'warning', message: 'No zone boundary within three tiles' };
  if (signal.aborted) return { status: 'warning', message: 'Probe cancelled' };
  const outcome = await player.navigateTo(
    target,
    AbortSignal.any([signal, AbortSignal.timeout(20000)]),
  );
  return outcome.status === 'completed'
    ? { message: 'Zone crossing arrived' }
    : { status: 'warning', message: `Zone crossing ${outcome.status}: ${outcome.reason}` };
}
