import { canStep } from './route.ts';
import type { CollisionGrid, LocalTile } from './route.ts';

const side = 64;
const size = side * side;
/** Moves in cardinal order; a wall location's rotation indexes this table (0 west, 1 north...). */
const directions = [
  { dx: -1, dz: 0, edge: 1, opposite: 4 },
  { dx: 0, dz: 1, edge: 2, opposite: 8 },
  { dx: 1, dz: 0, edge: 4, opposite: 1 },
  { dx: 0, dz: -1, edge: 8, opposite: 2 },
] as const;
/** Diagonal unit steps, searched after the cardinal ones. */
const diagonals = [
  [-1, 1],
  [1, 1],
  [1, -1],
  [-1, -1],
] as const;
/** Extra cost of passing through a closed door, so a plan avoids one when a free route exists. */
const doorCost = 20;

/**
 * A closed door or gate whose edges have been independently verified to have no other blockers.
 * A collision bit alone cannot establish this: multiple locations may contribute the same edge.
 */
export type PlannerDoor = Readonly<{
  id: number;
  tile: LocalTile;
  shape: number;
  rotation: number;
  /** Rotations proven to clear when this specific observed door is removed. */
  attributableRotations: readonly number[];
}>;

/** What the planner may use and avoid. */
export type PlanOptions = Readonly<{
  /** Local tiles the route must not enter. */
  avoid?: readonly LocalTile[];
  /** Whether a route may pass through closed doors. */
  allowDoors?: boolean;
  /** For `planTowards`: only end on a tile within this many tiles (Chebyshev) of the start. */
  reach?: number;
}>;

/** A planned blocked-edge crossing, not permission to execute it without fresh evidence. */
export type PlannedDoorCrossing = Readonly<{
  door: PlannerDoor;
  from: LocalTile;
  to: LocalTile;
}>;

/** A route over the observed grid, with the closed doors it must open on the way, in order. */
export type RoutePlan =
  | Readonly<{ status: 'none' }>
  | Readonly<{
      status: 'route';
      path: readonly LocalTile[];
      doors: readonly PlannerDoor[];
      crossings: readonly PlannedDoorCrossing[];
    }>;

/** Which edges (as a canonical key) belong to a door, so a blocked edge can be told from a wall. */
function doorEdges(doors: readonly PlannerDoor[]): Map<string, PlannerDoor> {
  const edges = new Map<string, PlannerDoor>();
  for (const door of doors) {
    // Only straight (0) and L-shaped (2) wall locations are doors; their edges are known.
    const possible =
      door.shape === 0
        ? [door.rotation]
        : door.shape === 2
          ? [door.rotation, (door.rotation + 1) % 4]
          : [];
    const rotations = door.attributableRotations.filter((rotation) => possible.includes(rotation));
    for (const rotation of rotations) {
      const direction = directions[rotation];
      if (direction) edges.set(edgeKey(door.tile, direction.dx, direction.dz), door);
    }
  }
  return edges;
}

/** The same key for an edge seen from either side. */
function edgeKey(tile: LocalTile, dx: number, dz: number): string {
  const other = { x: tile.x + dx, z: tile.z + dz };
  return tile.x * side + tile.z < other.x * side + other.z
    ? `${tile.x},${tile.z}|${other.x},${other.z}`
    : `${other.x},${other.z}|${tile.x},${tile.z}`;
}

/** The result of one Dijkstra exploration over the observed grid. */
type Exploration = Readonly<{
  best: Float64Array;
  previous: Int32Array;
  through: Map<number, PlannerDoor>;
  /** The first goal cell reached, or null when none was reachable or no goals were given. */
  reached: number | null;
}>;

/** Validates a grid and route points shared by every planner entry point. */
function validate(
  grid: CollisionGrid,
  points: readonly LocalTile[],
  doors: readonly PlannerDoor[],
  options: PlanOptions,
): void {
  if (
    !(grid.blocked instanceof Uint8Array) ||
    !(grid.edges instanceof Uint8Array) ||
    grid.blocked.length !== size ||
    grid.edges.length !== size
  )
    throw new Error('INVALID_GRID');
  const valid = (tile: LocalTile): boolean =>
    Number.isInteger(tile.x) &&
    tile.x >= 0 &&
    tile.x < side &&
    Number.isInteger(tile.z) &&
    tile.z >= 0 &&
    tile.z < side;
  if (
    !points.every(valid) ||
    !(options.avoid ?? []).every(valid) ||
    !doors.every(
      (door) =>
        valid(door.tile) &&
        Number.isInteger(door.rotation) &&
        door.rotation >= 0 &&
        door.rotation < 4,
    )
  )
    throw new Error('INVALID_ROUTE_POINT');
}

/** Explores the grid, stopping at the first goal when goals are supplied. */
function explore(
  grid: CollisionGrid,
  source: number,
  goalSet: ReadonlySet<number> | null,
  doors: readonly PlannerDoor[],
  options: PlanOptions,
): Exploration {
  const avoided = new Set((options.avoid ?? []).map((tile) => tile.x * side + tile.z));
  const edges = options.allowDoors === false ? new Map<string, PlannerDoor>() : doorEdges(doors);
  const best = new Float64Array(size).fill(Infinity);
  const previous = new Int32Array(size).fill(-1);
  const through = new Map<number, PlannerDoor>();
  if (grid.blocked[source] || avoided.has(source))
    return { best, previous, through, reached: null };
  best[source] = 0;
  // A small binary heap would be faster; the grid is 4096 cells, so a simple array is enough.
  const open: number[] = [source];
  while (open.length) {
    let pick = 0;
    for (let i = 1; i < open.length; i++)
      if ((best[open[i] as number] ?? Infinity) < (best[open[pick] as number] ?? Infinity))
        pick = i;
    const cell = open.splice(pick, 1)[0] as number;
    if (goalSet?.has(cell)) return { best, previous, through, reached: cell };
    const x = Math.floor(cell / side);
    const z = cell % side;
    for (const direction of directions) {
      const nx = x + direction.dx;
      const nz = z + direction.dz;
      if (nx < 0 || nz < 0 || nx >= side || nz >= side) continue;
      const next = nx * side + nz;
      if (grid.blocked[next] || avoided.has(next)) continue;
      const wall =
        ((grid.edges[cell] ?? 0) & direction.edge) !== 0 ||
        ((grid.edges[next] ?? 0) & direction.opposite) !== 0;
      let cost = 1;
      let door: PlannerDoor | undefined;
      if (wall) {
        door = edges.get(edgeKey({ x, z }, direction.dx, direction.dz));
        if (!door) continue;
        cost += doorCost;
      }
      const total = (best[cell] ?? Infinity) + cost;
      if (total < (best[next] ?? Infinity)) {
        if (best[next] === Infinity) open.push(next);
        best[next] = total;
        previous[next] = cell;
        if (door) through.set(next, door);
        else through.delete(next);
      }
    }
    // Diagonal steps never pass a door edge: they need every surrounding edge to be clear.
    for (const [dx, dz] of diagonals) {
      if (!canStep(grid, cell, dx, dz)) continue;
      const next = (x + dx) * side + (z + dz);
      if (avoided.has(next)) continue;
      const total = (best[cell] ?? Infinity) + 1;
      if (total < (best[next] ?? Infinity)) {
        if (best[next] === Infinity) open.push(next);
        best[next] = total;
        previous[next] = cell;
        through.delete(next);
      }
    }
  }
  return { best, previous, through, reached: null };
}

/** Rebuilds the path, and the doors crossed on it, ending at a cell reached by an exploration. */
function reconstruct(found: Exploration, source: number, cell: number): RoutePlan {
  const path: LocalTile[] = [];
  const crossings: PlannedDoorCrossing[] = [];
  for (let at = cell; at !== source; at = found.previous[at] as number) {
    const to = { x: Math.floor(at / side), z: at % side };
    path.push(to);
    const door = found.through.get(at);
    const prev = found.previous[at] as number;
    if (door) crossings.push({ door, from: { x: Math.floor(prev / side), z: prev % side }, to });
  }
  path.reverse();
  crossings.reverse();
  return { status: 'route', path, doors: crossings.map((crossing) => crossing.door), crossings };
}

/**
 * Finds the cheapest route to any goal tile over the observed grid, allowing a closed door's edge
 * at an extra cost and listing the doors used in order. Doors are treated only as passable edges:
 * a locked or otherwise refusing door is discovered by trying it, never assumed. Callers must
 * establish that each supplied door is the sole contributor to its blocked edges; this prototype
 * does not establish that fact and must not be wired to live movement until it can be proven.
 */
export function planRoute(
  grid: CollisionGrid,
  start: LocalTile,
  goals: readonly LocalTile[],
  doors: readonly PlannerDoor[],
  options: PlanOptions = {},
): RoutePlan {
  validate(grid, [start, ...goals], doors, options);
  const goalSet = new Set(goals.map((tile) => tile.x * side + tile.z));
  if (goalSet.size === 0) return { status: 'none' };
  const source = start.x * side + start.z;
  const found = explore(grid, source, goalSet, doors, options);
  return found.reached === null ? { status: 'none' } : reconstruct(found, source, found.reached);
}

/**
 * Routes to the reachable tile nearest a far target, for a destination beyond the observed area.
 * It only moves strictly closer than the start, so a dead end returns `none` instead of wandering.
 * Distance is straight-line, which is a heuristic, not proof that the target is reachable.
 */
export function planTowards(
  grid: CollisionGrid,
  start: LocalTile,
  target: Readonly<{ x: number; z: number }>,
  doors: readonly PlannerDoor[],
  options: PlanOptions = {},
): RoutePlan {
  validate(grid, [start], doors, options);
  if (!Number.isFinite(target.x) || !Number.isFinite(target.z))
    throw new Error('INVALID_ROUTE_POINT');
  const source = start.x * side + start.z;
  const found = explore(grid, source, null, doors, options);
  const distance = (cell: number): number =>
    (Math.floor(cell / side) - target.x) ** 2 + ((cell % side) - target.z) ** 2;
  let choice = -1;
  for (let cell = 0; cell < size; cell++) {
    if (cell === source || found.best[cell] === Infinity) continue;
    if (
      options.reach !== undefined &&
      Math.max(Math.abs(Math.floor(cell / side) - start.x), Math.abs((cell % side) - start.z)) >
        options.reach
    )
      continue;
    if (
      choice < 0 ||
      distance(cell) < distance(choice) ||
      (distance(cell) === distance(choice) && (found.best[cell] ?? 0) < (found.best[choice] ?? 0))
    )
      choice = cell;
  }
  if (choice < 0 || distance(choice) >= distance(source)) return { status: 'none' };
  return reconstruct(found, source, choice);
}
