import type { CollisionGrid, LocalTile } from './route.ts';

/** Checks both sides of one cardinal edge without implying either tile is walkable. */
export function hasClearInteractionEdge(
  grid: CollisionGrid,
  from: LocalTile,
  to: LocalTile,
): boolean {
  if (
    ![from.x, from.z, to.x, to.z].every(
      (value) => Number.isInteger(value) && value >= 0 && value < 64,
    ) ||
    grid.edges.length !== 4096
  )
    return false;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const edge: readonly [number, number] | null =
    dx === 1 && dz === 0
      ? [4, 1]
      : dx === -1 && dz === 0
        ? [1, 4]
        : dx === 0 && dz === 1
          ? [2, 8]
          : dx === 0 && dz === -1
            ? [8, 2]
            : null;
  if (!edge) return false;
  return (
    ((grid.edges[from.x * 64 + from.z] ?? 0) & edge[0]) === 0 &&
    ((grid.edges[to.x * 64 + to.z] ?? 0) & edge[1]) === 0
  );
}
