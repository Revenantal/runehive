import type { CollisionGrid, LocalTile } from './route.ts';

const directions = [
  { dx: -1, dz: 0, bit: 1, opposite: 4 },
  { dx: 0, dz: 1, bit: 2, opposite: 8 },
  { dx: 1, dz: 0, bit: 4, opposite: 1 },
  { dx: 0, dz: -1, bit: 8, opposite: 2 },
] as const;

/** Compares a validated scene against a hypothetical replay with exactly this door omitted. */
export function attributableDoorRotations(
  before: CollisionGrid,
  withoutDoor: CollisionGrid,
  tile: LocalTile,
  shape: number,
  rotation: number,
): readonly number[] {
  if (
    !Number.isInteger(tile.x) ||
    !Number.isInteger(tile.z) ||
    tile.x < 0 ||
    tile.x >= 64 ||
    tile.z < 0 ||
    tile.z >= 64 ||
    !Number.isInteger(rotation) ||
    rotation < 0 ||
    rotation > 3 ||
    before.edges.length !== 4096 ||
    withoutDoor.edges.length !== 4096
  )
    return [];
  const rotations = shape === 0 ? [rotation] : shape === 2 ? [rotation, (rotation + 1) % 4] : [];
  return rotations.filter((index) => {
    const direction = directions[index];
    if (!direction) return false;
    const nx = tile.x + direction.dx;
    const nz = tile.z + direction.dz;
    if (nx < 0 || nx >= 64 || nz < 0 || nz >= 64) return false;
    const a = tile.x * 64 + tile.z;
    const b = nx * 64 + nz;
    return (
      ((before.edges[a] ?? 0) & direction.bit) !== 0 &&
      ((before.edges[b] ?? 0) & direction.opposite) !== 0 &&
      ((withoutDoor.edges[a] ?? 0) & direction.bit) === 0 &&
      ((withoutDoor.edges[b] ?? 0) & direction.opposite) === 0
    );
  });
}
