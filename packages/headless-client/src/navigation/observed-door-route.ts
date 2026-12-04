import { buildCandidateScene, buildCandidateWithoutLocation } from './candidate-scene.ts';
import { attributableDoorRotations } from './door-edge-attribution.ts';
import { localPerceptionRadius } from './local-perception.ts';
import { hasClearInteractionEdge } from './interaction-reach.ts';
import { movementWindowOrigin } from './movement-window.ts';
import { observeLocations } from './observed-locations.ts';
import { hasObservedRefreshEvidence } from './observed-refresh.ts';
import { planRoute, planTowards } from './transition-planner.ts';
import type { PlannerDoor, RoutePlan } from './transition-planner.ts';
import type { StaticAssets } from './client-assets.ts';
import type { SceneJournalSnapshot } from './scene-journal.ts';
import type { MovementScene } from '../actions/movement-controller.ts';
import type { Tile } from '../state/position.ts';
import type { RouteDiagnostics } from './journey-progress.ts';

/** A fresh planning result, not permission to execute a movement or location action. */
export type ObservedDoorRoute =
  | Readonly<{ status: 'unknown'; reason: string }>
  | Readonly<{
      status: 'planned';
      route: RoutePlan;
      options: ReadonlyMap<PlannerDoor, number>;
      /** True when the destination lies beyond the observed area and the route only heads for it. */
      partial: boolean;
      diagnostics: RouteDiagnostics;
    }>;

/** Plans only through observed, fresh and independently attributable door edges. */
export function planObservedDoorRoute(
  assets: StaticAssets,
  journal: SceneJournalSnapshot,
  scene: MovementScene,
  position: Tile,
  destination: Tile,
  interaction = false,
): ObservedDoorRoute {
  const unknown = (reason: string): ObservedDoorRoute => ({ status: 'unknown', reason });
  if (!scene.ticket.isCurrent()) return unknown('scene-stale');
  if (
    position.level !== scene.level ||
    destination.level !== scene.level ||
    movementWindowOrigin(assets.origin, position)?.x !== scene.origin.x ||
    movementWindowOrigin(assets.origin, position)?.z !== scene.origin.z
  )
    return unknown('unsupported-scene-or-level');
  const candidate = buildCandidateScene(assets, journal, assets.origin, scene.level, scene.origin);
  if (
    candidate.status !== 'candidate' ||
    journal.status !== 'available' ||
    !hasObservedRefreshEvidence(candidate, journal)
  )
    return unknown('scene-unavailable');
  if (
    scene.grid.edges.length !== 4096 ||
    scene.grid.blocked.length !== 4096 ||
    (scene.observed !== undefined && scene.observed.length !== 4096)
  )
    return unknown('scene-mismatch');
  // A validated movement grid may hide more tiles, but must never unmask the candidate.
  for (let i = 0; i < 4096; i++)
    if (
      scene.grid.edges[i] !== candidate.grid.edges[i] ||
      (candidate.grid.blocked[i] !== 0 && scene.grid.blocked[i] === 0) ||
      (scene.observed !== undefined &&
        ((scene.observed[i] !== 0 && scene.observed[i] !== 1) ||
          (scene.observed[i] === 0 && scene.grid.blocked[i] === 0)))
    )
      return unknown('scene-mismatch');
  const observed = observeLocations(assets, journal, assets.origin, scene.level);
  if (observed.status !== 'observed') return unknown('locations-unavailable');
  const doors: PlannerDoor[] = [];
  const openable: Array<Readonly<{ x: number; z: number }>> = [];
  let candidates = 0;
  const options = new Map<PlannerDoor, number>();
  for (const location of observed.locations) {
    if (
      (location.shape !== 0 && location.shape !== 2) ||
      Math.max(Math.abs(location.x - position.x), Math.abs(location.z - position.z)) >
        localPerceptionRadius
    )
      continue;
    const localX = location.x - scene.origin.x;
    const localZ = location.z - scene.origin.z;
    if (
      scene.observed &&
      (scene.observed.length !== 4096 ||
        localX < 0 ||
        localX >= 64 ||
        localZ < 0 ||
        localZ >= 64 ||
        scene.observed[localX * 64 + localZ] !== 1)
    )
      continue;
    const label = assets.labels.get(location.id);
    const option = label?.options.findIndex((item) => item?.trim().toLowerCase() === 'open') ?? -1;
    if (option < 0) continue;
    if (++candidates > 64) return unknown('door-budget-exhausted');
    openable.push({ x: location.x, z: location.z });
    const removed = buildCandidateWithoutLocation(
      assets,
      journal,
      assets.origin,
      scene.level,
      location,
      scene.origin,
    );
    if (removed.status !== 'candidate') return unknown('door-attribution-unavailable');
    const tile = { x: location.x - scene.origin.x, z: location.z - scene.origin.z };
    const attributableRotations = attributableDoorRotations(
      candidate.grid,
      removed.grid,
      tile,
      location.shape,
      location.rotation,
    );
    if (!attributableRotations.length) continue;
    const door = {
      id: location.id,
      tile,
      shape: location.shape,
      rotation: location.rotation,
      attributableRotations,
    };
    doors.push(door);
    options.set(door, option + 1);
  }
  let route: RoutePlan;
  const local = { x: destination.x - scene.origin.x, z: destination.z - scene.origin.z };
  const targetZone = `${Math.floor(destination.x / 8) * 8}:${Math.floor(destination.z / 8) * 8}`;
  // Like the ordinary client, a destination that cannot be stood on (or cannot yet be observed)
  // is approached as closely as the observed scene allows rather than refused.
  const partial =
    Math.max(Math.abs(destination.x - position.x), Math.abs(destination.z - position.z)) >
      localPerceptionRadius ||
    !observed.zoneMap.has(targetZone) ||
    (local.x >= 0 && local.x < 64 && local.z >= 0 && local.z < 64
      ? scene.grid.blocked[local.x * 64 + local.z] !== 0 ||
        (scene.observed !== undefined && scene.observed[local.x * 64 + local.z] !== 1)
      : true);
  const inWindow = local.x >= 0 && local.x < 64 && local.z >= 0 && local.z < 64;
  const inPerception =
    Math.max(Math.abs(destination.x - position.x), Math.abs(destination.z - position.z)) <=
    localPerceptionRadius;
  const target: RouteDiagnostics['target'] = !inWindow
    ? 'outside-window'
    : !inPerception
      ? 'outside-perception'
      : !observed.zoneMap.has(targetZone)
        ? 'unrefreshed'
        : scene.observed?.length !== 4096 ||
            scene.observed[local.x * 64 + local.z] !== 1 ||
            scene.grid.blocked[local.x * 64 + local.z]
          ? 'not-walkable-or-masked'
          : 'walkable';
  const fullyObserved = (x: number, z: number): boolean =>
    x >= scene.origin.x &&
    x < scene.origin.x + 64 &&
    z >= scene.origin.z &&
    z < scene.origin.z + 64 &&
    Math.max(Math.abs(x - position.x), Math.abs(z - position.z)) <= localPerceptionRadius &&
    scene.observed?.length === 4096 &&
    scene.observed[(x - scene.origin.x) * 64 + z - scene.origin.z] === 1 &&
    observed.zoneMap.has(`${Math.floor(x / 8) * 8}:${Math.floor(z / 8) * 8}`);
  const neighborhoodObserved = (x: number, z: number): boolean =>
    fullyObserved(x, z) &&
    fullyObserved(x - 1, z) &&
    fullyObserved(x + 1, z) &&
    fullyObserved(x, z - 1) &&
    fullyObserved(x, z + 1);
  const diagnostics = (
    interactionGoals: number | null,
    interactionSides: RouteDiagnostics['interactionSides'] = null,
  ): RouteDiagnostics => ({
    target,
    openableDoors: openable.filter((door) => fullyObserved(door.x, door.z)).length,
    attributableDoors: doors.filter((door) =>
      neighborhoodObserved(scene.origin.x + door.tile.x, scene.origin.z + door.tile.z),
    ).length,
    interactionGoals: neighborhoodObserved(destination.x, destination.z) ? interactionGoals : null,
    interactionSides: neighborhoodObserved(destination.x, destination.z) ? interactionSides : null,
  });
  try {
    const start = { x: position.x - scene.origin.x, z: position.z - scene.origin.z };
    if (
      interaction &&
      local.x >= 1 &&
      local.x < 63 &&
      local.z >= 1 &&
      local.z < 63 &&
      observed.zoneMap.has(targetZone) &&
      (scene.observed === undefined || scene.observed[local.x * 64 + local.z] === 1) &&
      Math.max(Math.abs(destination.x - position.x), Math.abs(destination.z - position.z)) <=
        localPerceptionRadius
    ) {
      const index = local.x * 64 + local.z;
      const goals = scene.grid.blocked[index] ? [] : [local];
      const sides: Array<'north' | 'south' | 'east' | 'west'> = [];
      for (const { dx, dz, side } of [
        { dx: 1, dz: 0, side: 'east' as const },
        { dx: -1, dz: 0, side: 'west' as const },
        { dx: 0, dz: 1, side: 'north' as const },
        { dx: 0, dz: -1, side: 'south' as const },
      ]) {
        const x = local.x + dx;
        const z = local.z + dz;
        const neighbour = x * 64 + z;
        if (
          !scene.grid.blocked[neighbour] &&
          hasClearInteractionEdge(scene.grid, { x, z }, local)
        ) {
          goals.push({ x, z });
          sides.push(side);
        }
      }
      route = planRoute(scene.grid, start, goals, doors);
      if (!scene.ticket.isCurrent()) return unknown('scene-stale');
      return {
        status: 'planned',
        route,
        options,
        partial: true,
        diagnostics: diagnostics(goals.length, sides),
      };
    }
    route = partial
      ? planTowards(
          scene.grid,
          start,
          { x: destination.x - scene.origin.x, z: destination.z - scene.origin.z },
          doors,
          // Stop short of the edge of what is perceived: the character keeps moving while the
          // request is made, and a target that has slipped out of view would be refused.
          { reach: localPerceptionRadius - 2 },
        )
      : planRoute(
          scene.grid,
          start,
          [{ x: destination.x - scene.origin.x, z: destination.z - scene.origin.z }],
          doors,
        );
  } catch {
    return unknown('unsupported-scene-or-destination');
  }
  if (!scene.ticket.isCurrent()) return unknown('scene-stale');
  return { status: 'planned', route, options, partial, diagnostics: diagnostics(null) };
}
