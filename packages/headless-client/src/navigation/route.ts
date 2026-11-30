// Adapted from the Runehive navigation experiment and pinned LostCity client collision behavior.
// Client reference: 7d6ca61abda277cfed87d542e9e4aa3fe383b38d; see ../../LOSTCITY-LICENSE.

/** A local tile in a single 64-by-64 region. */
export type LocalTile = Readonly<{ x: number; z: number }>;
/** A prevalidated collision grid; acquiring and validating scene freshness is a separate task. */
export type CollisionGrid = Readonly<{ blocked: Uint8Array; edges: Uint8Array }>;
const side = 64;
const size = side * side;
const directions = [
  { dx: -1, dz: 0, edge: 1, opposite: 4 },
  { dx: 0, dz: 1, edge: 2, opposite: 8 },
  { dx: 1, dz: 0, edge: 4, opposite: 1 },
  { dx: 0, dz: -1, edge: 8, opposite: 2 },
] as const;

/** Checks that a local coordinate lies within a supported region. */
function valid(tile: LocalTile): boolean {
  return (
    Number.isInteger(tile.x) &&
    tile.x >= 0 &&
    tile.x < side &&
    Number.isInteger(tile.z) &&
    tile.z >= 0 &&
    tile.z < side
  );
}

/** Searches cardinal edges only; null means no route in this model, not proof of in-game blockage. */
export function findRoute(
  grid: CollisionGrid,
  start: LocalTile,
  target: LocalTile,
): readonly LocalTile[] | null {
  if (
    !(grid.blocked instanceof Uint8Array) ||
    grid.blocked.length !== size ||
    !(grid.edges instanceof Uint8Array) ||
    grid.edges.length !== size
  )
    throw new Error('INVALID_COLLISION_GRID');
  if (!valid(start) || !valid(target)) throw new Error('INVALID_ROUTE_POINT');
  const source = start.x * side + start.z;
  const goal = target.x * side + target.z;
  if (grid.blocked[source] || grid.blocked[goal]) return null;
  const previous = new Int32Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = source;
  previous[source] = source;
  while (head < tail && previous[goal] === -1) {
    const cell = queue[head++];
    if (cell === undefined) throw new Error('INVALID_ROUTE_STATE');
    const x = Math.floor(cell / side);
    const z = cell % side;
    for (const direction of directions) {
      const nx = x + direction.dx;
      const nz = z + direction.dz;
      if (!valid({ x: nx, z: nz })) continue;
      const next = nx * side + nz;
      if (
        grid.blocked[next] ||
        ((grid.edges[cell] ?? 0) & direction.edge) !== 0 ||
        ((grid.edges[next] ?? 0) & direction.opposite) !== 0 ||
        previous[next] !== -1
      )
        continue;
      previous[next] = cell;
      queue[tail++] = next;
    }
  }
  if (previous[goal] === -1) return null;
  const route: LocalTile[] = [];
  let at = goal;
  while (at !== source) {
    route.push({ x: Math.floor(at / side), z: at % side });
    const next = previous[at];
    if (next === undefined || next < 0) throw new Error('INVALID_ROUTE_STATE');
    at = next;
  }
  route.reverse();
  return route;
}
