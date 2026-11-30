import { buildCollisionGrid } from './collision-grid.ts';
import type { LocationCollision, Placement } from './collision-grid.ts';
import type { CollisionGrid } from './route.ts';

/** Static assets for one region relative to the requested center region. */
export type NeighborRegion = Readonly<{
  dx: number;
  dz: number;
  flags: Uint8Array;
  placements: readonly Placement[];
}>;
const side = 64;
const plane = side * side;

/**
 * Builds a static grid using all nine neighboring archives, including incoming footprints.
 * The result alone does not attest live dynamic coverage or scene freshness.
 */
export function buildCoveredCollisionGrid(
  regions: readonly NeighborRegion[],
  definitions: ReadonlyMap<number, LocationCollision>,
  level: number,
): CollisionGrid {
  if (regions.length !== 9) throw new Error('INCOMPLETE_NEIGHBOR_COVERAGE');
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
    indexed.set(key, region);
  }
  const center = indexed.get('0:0');
  if (!center) throw new Error('INCOMPLETE_NEIGHBOR_COVERAGE');
  const grid = buildCollisionGrid(center.flags, center.placements, definitions, level);
  /** Blocks the part of an external footprint that overlaps the center region. */
  function mark(x: number, z: number): void {
    if (x >= 0 && x < side && z >= 0 && z < side) grid.blocked[x * side + z] = 1;
  }
  for (const region of regions) {
    if (region === center) continue;
    // Validate every placement and definition, even when its footprint is outside the center.
    buildCollisionGrid(region.flags, region.placements, definitions, level);
    for (const p of region.placements) {
      const def = definitions.get(p.id);
      if (!def) throw new Error('UNKNOWN_LOCATION_DEFINITION');
      const bridge = ((region.flags[plane + p.x * side + p.z] ?? 0) & 2) !== 0;
      if (p.level - Number(bridge) !== level || !def.blockwalk || p.shape <= 3 || p.shape === 22)
        continue;
      const x = region.dx * side + p.x;
      const z = region.dz * side + p.z;
      const swap = p.rotation === 1 || p.rotation === 3;
      const width = swap ? def.length : def.width;
      const length = swap ? def.width : def.length;
      for (let dx = 0; dx < width; dx++) for (let dz = 0; dz < length; dz++) mark(x + dx, z + dz);
    }
  }
  return grid;
}
