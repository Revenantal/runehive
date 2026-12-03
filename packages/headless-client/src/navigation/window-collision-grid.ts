import { buildCollisionGrid } from './collision-grid.ts';
import type { LocationCollision, Placement } from './collision-grid.ts';
import type { NeighborRegion } from './covered-collision-grid.ts';
import type { CollisionGrid } from './route.ts';

const side = 64;
const plane = side * side;

/** Builds a shifted 64×64 static window from nine validated neighboring map regions. */
export function buildWindowCollisionGrid(
  regions: readonly NeighborRegion[],
  definitions: ReadonlyMap<number, LocationCollision>,
  assetsOrigin: Readonly<{ x: number; z: number }>,
  windowOrigin: Readonly<{ x: number; z: number }>,
  level: number,
): CollisionGrid {
  if (
    ![assetsOrigin.x, assetsOrigin.z, windowOrigin.x, windowOrigin.z].every(Number.isSafeInteger) ||
    assetsOrigin.x % side !== 0 ||
    assetsOrigin.z % side !== 0 ||
    windowOrigin.x < assetsOrigin.x - side ||
    windowOrigin.z < assetsOrigin.z - side ||
    windowOrigin.x + side > assetsOrigin.x + 2 * side ||
    windowOrigin.z + side > assetsOrigin.z + 2 * side ||
    windowOrigin.x < 0 ||
    windowOrigin.z < 0 ||
    windowOrigin.x + side - 1 > 16383 ||
    windowOrigin.z + side - 1 > 16383 ||
    regions.length !== 9
  )
    throw new Error('INVALID_COLLISION_WINDOW');
  const indexed = new Map<string, NeighborRegion>();
  for (const region of regions) {
    if (
      !Number.isInteger(region.dx) ||
      !Number.isInteger(region.dz) ||
      Math.abs(region.dx) > 1 ||
      Math.abs(region.dz) > 1
    )
      throw new Error('INVALID_NEIGHBOR_REGION');
    const key = `${region.dx}:${region.dz}`;
    if (indexed.has(key)) throw new Error('DUPLICATE_NEIGHBOR_REGION');
    // Validate even placements that do not overlap this window.
    buildCollisionGrid(region.flags, region.placements, definitions, level);
    indexed.set(key, region);
  }
  const flags = new Uint8Array(4 * plane);
  for (let x = 0; x < side; x++)
    for (let z = 0; z < side; z++) {
      const worldX = windowOrigin.x + x;
      const worldZ = windowOrigin.z + z;
      const dx = Math.floor((worldX - assetsOrigin.x) / side);
      const dz = Math.floor((worldZ - assetsOrigin.z) / side);
      const region = indexed.get(`${dx}:${dz}`);
      if (!region) throw new Error('INCOMPLETE_NEIGHBOR_COVERAGE');
      const localX = worldX - assetsOrigin.x - dx * side;
      const localZ = worldZ - assetsOrigin.z - dz * side;
      for (let layer = 0; layer < 4; layer++)
        flags[layer * plane + x * side + z] =
          region.flags[layer * plane + localX * side + localZ] ?? 0;
    }
  const placements: Placement[] = [];
  const outside: Array<{ placement: Placement; region: NeighborRegion; x: number; z: number }> = [];
  for (const region of regions)
    for (const placement of region.placements) {
      const x = assetsOrigin.x + region.dx * side + placement.x - windowOrigin.x;
      const z = assetsOrigin.z + region.dz * side + placement.z - windowOrigin.z;
      if (x >= 0 && x < side && z >= 0 && z < side) placements.push({ ...placement, x, z });
      else outside.push({ placement, region, x, z });
    }
  const grid = buildCollisionGrid(flags, placements, definitions, level);
  for (const { placement, region, x, z } of outside) {
    const def = definitions.get(placement.id);
    if (!def) throw new Error('UNKNOWN_LOCATION_DEFINITION');
    const bridge = ((region.flags[plane + placement.x * side + placement.z] ?? 0) & 2) !== 0;
    if (
      placement.level - Number(bridge) !== level ||
      !def.blockwalk ||
      placement.shape <= 3 ||
      placement.shape === 22
    )
      continue;
    const swap = placement.rotation === 1 || placement.rotation === 3;
    const width = swap ? def.length : def.width;
    const length = swap ? def.width : def.length;
    for (let dx = 0; dx < width; dx++)
      for (let dz = 0; dz < length; dz++) {
        const xx = x + dx;
        const zz = z + dz;
        if (xx >= 0 && xx < side && zz >= 0 && zz < side) grid.blocked[xx * side + zz] = 1;
      }
  }
  return grid;
}
