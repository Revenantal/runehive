import type { CollisionGrid } from './route.ts';
import type { Tile } from '../state/position.ts';

/** Restricts a single walk without changing collision evidence on the permitted tiles. */
export function zoneBoundedGrid(
  grid: CollisionGrid,
  origin: Readonly<{ x: number; z: number }>,
  start: Tile,
  target: Tile,
): CollisionGrid | null {
  if (
    !(grid.blocked instanceof Uint8Array) ||
    !(grid.edges instanceof Uint8Array) ||
    grid.blocked.length !== 4096 ||
    grid.edges.length !== 4096 ||
    ![origin.x, origin.z, start.x, start.z, target.x, target.z].every(Number.isSafeInteger) ||
    start.level !== target.level
  )
    return null;
  const zoneX = Math.floor(start.x / 8);
  const zoneZ = Math.floor(start.z / 8);
  const crosses = Math.floor(target.x / 8) !== zoneX || Math.floor(target.z / 8) !== zoneZ;
  if (crosses && Math.abs(target.x - start.x) + Math.abs(target.z - start.z) !== 1) return null;
  const blocked = Uint8Array.from(grid.blocked);
  for (let x = 0; x < 64; x++)
    for (let z = 0; z < 64; z++) {
      const absoluteX = origin.x + x;
      const absoluteZ = origin.z + z;
      const inStartZone =
        Math.floor(absoluteX / 8) === zoneX && Math.floor(absoluteZ / 8) === zoneZ;
      const isCrossingTarget = crosses && absoluteX === target.x && absoluteZ === target.z;
      if (!inStartZone && !isCrossingTarget) blocked[x * 64 + z] = 1;
    }
  return { blocked, edges: Uint8Array.from(grid.edges) };
}
