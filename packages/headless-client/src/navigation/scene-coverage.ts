import type { NeighborRegion } from './covered-collision-grid.ts';
import type { ZoneAddress } from './zone-projection.ts';

const side = 64;
const plane = side * side;
/** A candidate mask: 1 means the tile must remain unavailable. */
export type CandidateCoverage = Readonly<{ unavailable: Uint8Array }>;

/**
 * Masks tiles affected by unobserved zone anchors or unsupported bridge-level changes.
 * Observed zones and the static footprint bound must be established independently;
 * this calculation alone does not attest freshness or permit a movement request.
 */
export function calculateCandidateCoverage(
  origin: Readonly<{ x: number; z: number }>,
  level: number,
  regions: readonly NeighborRegion[],
  observedZones: readonly ZoneAddress[],
  maximumFootprint: number,
  windowOrigin: Readonly<{ x: number; z: number }> = origin,
): CandidateCoverage {
  if (
    !Number.isSafeInteger(origin.x) ||
    !Number.isSafeInteger(origin.z) ||
    origin.x < 64 ||
    origin.z < 64 ||
    origin.x + 127 > 16383 ||
    origin.z + 127 > 16383 ||
    origin.x % side !== 0 ||
    origin.z % side !== 0 ||
    !Number.isSafeInteger(windowOrigin.x) ||
    !Number.isSafeInteger(windowOrigin.z) ||
    windowOrigin.x < origin.x - side ||
    windowOrigin.z < origin.z - side ||
    windowOrigin.x + side > origin.x + 2 * side ||
    windowOrigin.z + side > origin.z + 2 * side ||
    windowOrigin.x < 0 ||
    windowOrigin.z < 0 ||
    windowOrigin.x + side - 1 > 16383 ||
    windowOrigin.z + side - 1 > 16383 ||
    !Number.isInteger(level) ||
    level < 0 ||
    level > 3 ||
    !Number.isInteger(maximumFootprint) ||
    maximumFootprint < 1 ||
    maximumFootprint > 64
  )
    throw new Error('INVALID_COVERAGE_INPUT');
  if (regions.length !== 9) throw new Error('INCOMPLETE_NEIGHBOR_COVERAGE');
  const maps = new Map<string, NeighborRegion>();
  for (const region of regions) {
    if (
      !Number.isInteger(region.dx) ||
      !Number.isInteger(region.dz) ||
      Math.abs(region.dx) > 1 ||
      Math.abs(region.dz) > 1 ||
      !(region.flags instanceof Uint8Array) ||
      region.flags.length !== 4 * plane
    )
      throw new Error('INVALID_COVERAGE_REGION');
    const key = `${region.dx}:${region.dz}`;
    if (maps.has(key)) throw new Error('DUPLICATE_NEIGHBOR_REGION');
    maps.set(key, region);
  }
  const known = new Set<string>();
  for (const zone of observedZones) {
    if (
      !Number.isSafeInteger(zone.x) ||
      !Number.isSafeInteger(zone.z) ||
      zone.x < 0 ||
      zone.z < 0 ||
      zone.x > 16376 ||
      zone.z > 16376 ||
      zone.x % 8 !== 0 ||
      zone.z % 8 !== 0 ||
      zone.level !== level
    )
      throw new Error('INVALID_COVERAGE_ZONE');
    known.add(`${zone.x}:${zone.z}`);
  }
  const unavailable = new Uint8Array(plane).fill(1);
  /** Returns whether this anchor lies on a bridge, or lacks its terrain region. */
  function unknownBridge(x: number, z: number): boolean {
    const dx = Math.floor((x - origin.x) / side);
    const dz = Math.floor((z - origin.z) / side);
    const map = maps.get(`${dx}:${dz}`);
    if (!map) return true;
    const localX = x - origin.x - dx * side;
    const localZ = z - origin.z - dz * side;
    return ((map.flags[plane + localX * side + localZ] ?? 0) & 2) !== 0;
  }
  for (let localX = 1; localX < side - 1; localX++) {
    for (let localZ = 1; localZ < side - 1; localZ++) {
      const x = windowOrigin.x + localX;
      const z = windowOrigin.z + localZ;
      const minX = x - maximumFootprint + 1;
      const minZ = z - maximumFootprint + 1;
      let supported = true;
      for (let zx = Math.floor(minX / 8) * 8; zx <= x + 1 && supported; zx += 8)
        for (let zz = Math.floor(minZ / 8) * 8; zz <= z + 1; zz += 8)
          if (!known.has(`${zx}:${zz}`)) {
            supported = false;
            break;
          }
      for (let ax = minX; ax <= x + 1 && supported; ax++)
        for (let az = minZ; az <= z + 1; az++)
          if (unknownBridge(ax, az)) {
            supported = false;
            break;
          }
      if (supported) unavailable[localX * side + localZ] = 0;
    }
  }
  return { unavailable };
}
