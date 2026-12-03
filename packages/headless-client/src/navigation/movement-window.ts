/** Chooses an 8-aligned 64×64 planning window centered near a position within loaded assets. */
export function movementWindowOrigin(
  assetsOrigin: Readonly<{ x: number; z: number }>,
  tile: Readonly<{ x: number; z: number }>,
): Readonly<{ x: number; z: number }> | null {
  if (![assetsOrigin.x, assetsOrigin.z, tile.x, tile.z].every(Number.isSafeInteger)) return null;
  if (
    tile.x < assetsOrigin.x - 64 ||
    tile.z < assetsOrigin.z - 64 ||
    tile.x >= assetsOrigin.x + 128 ||
    tile.z >= assetsOrigin.z + 128
  )
    return null;
  const clamp = (value: number, base: number): number =>
    Math.min(base + 64, Math.max(base - 64, Math.floor((value - 32) / 8) * 8));
  const x = clamp(tile.x, assetsOrigin.x);
  const z = clamp(tile.z, assetsOrigin.z);
  // The position must keep a margin from the always-blocked window edge.
  if (tile.x - x < 1 || tile.x - x > 62 || tile.z - z < 1 || tile.z - z > 62) return null;
  return { x, z };
}
