// Adapted from the Runehive collision experiment and pinned LostCity client collision behavior.
// Client reference: 7d6ca61abda277cfed87d542e9e4aa3fe383b38d; see ../../LOSTCITY-LICENSE.
import { terrainGroundBlocks } from './terrain.ts';
import type { CollisionGrid } from './route.ts';

/** A location placement derived from a verified client-visible map archive. */
export type Placement = Readonly<{
  id: number;
  x: number;
  z: number;
  level: number;
  rotation: number;
  shape: number;
}>;
/** The collision-relevant part of a client location definition. */
export type LocationCollision = Readonly<{
  width: number;
  length: number;
  blockwalk: boolean;
  active?: boolean;
}>;
const side = 64;
const plane = side * side;
const directions = [
  { dx: -1, dz: 0, bit: 1, opposite: 4 },
  { dx: 0, dz: 1, bit: 2, opposite: 8 },
  { dx: 1, dz: 0, bit: 4, opposite: 1 },
  { dx: 0, dz: -1, bit: 8, opposite: 2 },
] as const;

/** Builds a static grid from supplied placements; missing neighboring footprints and dynamic state remain unknown. */
export function buildCollisionGrid(
  flags: Uint8Array,
  placements: readonly Placement[],
  definitions: ReadonlyMap<number, LocationCollision>,
  level: number,
): CollisionGrid {
  if (!Number.isInteger(level) || level < 0 || level > 3) throw new Error('INVALID_LEVEL');
  const ground = terrainGroundBlocks(flags);
  const blocked = ground.slice(level * plane, (level + 1) * plane);
  const edges = new Uint8Array(plane);
  /** Marks a tile inside this region as blocked. */
  function mark(x: number, z: number): void {
    if (x >= 0 && z >= 0 && x < side && z < side) blocked[x * side + z] = 1;
  }
  for (let i = 0; i < side; i++) {
    mark(0, i);
    mark(side - 1, i);
    mark(i, 0);
    mark(i, side - 1);
  }
  for (const p of placements) {
    if (
      ![p.id, p.x, p.z, p.level, p.rotation, p.shape].every(Number.isSafeInteger) ||
      p.id < 0 ||
      p.x < 0 ||
      p.x >= side ||
      p.z < 0 ||
      p.z >= side ||
      p.level < 0 ||
      p.level > 3 ||
      p.rotation < 0 ||
      p.rotation > 3 ||
      p.shape < 0 ||
      p.shape > 22
    )
      throw new Error('INVALID_PLACEMENT');
    const def = definitions.get(p.id);
    if (
      !def ||
      !Number.isSafeInteger(def.width) ||
      def.width < 1 ||
      def.width > side ||
      !Number.isSafeInteger(def.length) ||
      def.length < 1 ||
      def.length > side ||
      typeof def.blockwalk !== 'boolean'
    )
      throw new Error('UNKNOWN_LOCATION_DEFINITION');
    const bridge = ((flags[plane + p.x * side + p.z] ?? 0) & 2) !== 0;
    if (p.level - Number(bridge) !== level || !def.blockwalk) continue;
    if (p.shape === 22) {
      if (typeof def.active !== 'boolean') throw new Error('UNKNOWN_LOCATION_DEFINITION');
      if (def.active) mark(p.x, p.z);
    } else if (p.shape === 0 || p.shape === 2) {
      const rotations = p.shape === 0 ? [p.rotation] : [p.rotation, (p.rotation + 1) % 4];
      for (const rotation of rotations) {
        const direction = directions[rotation];
        if (!direction) throw new Error('INVALID_PLACEMENT');
        const index = p.x * side + p.z;
        edges[index] = (edges[index] ?? 0) | direction.bit;
        const x = p.x + direction.dx;
        const z = p.z + direction.dz;
        if (x >= 0 && z >= 0 && x < side && z < side) {
          const neighbor = x * side + z;
          edges[neighbor] = (edges[neighbor] ?? 0) | direction.opposite;
        }
      }
    } else if (p.shape !== 1 && p.shape !== 3) {
      const swap = p.rotation === 1 || p.rotation === 3;
      const width = swap ? def.length : def.width;
      const length = swap ? def.width : def.length;
      for (let dx = 0; dx < width; dx++)
        for (let dz = 0; dz < length; dz++) mark(p.x + dx, p.z + dz);
    }
  }
  return { blocked, edges };
}
