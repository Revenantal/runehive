import { buildCoveredCollisionGrid } from './covered-collision-grid.ts';
import { calculateCandidateCoverage } from './scene-coverage.ts';
import { observeLocations } from './observed-locations.ts';
import type { StaticAssets } from './client-assets.ts';
import type { NeighborRegion } from './covered-collision-grid.ts';
import type { CollisionGrid } from './route.ts';
import type { SceneJournalSnapshot } from './scene-journal.ts';
import type { SceneLocation } from './zone-projection.ts';

/** An internal candidate, not a fresh collision ticket or authorization to move. */
export type CandidateSceneResult =
  | Readonly<{
      status: 'unknown';
      reason: 'journal-unavailable' | 'coverage-incomplete' | 'invalid';
    }>
  | Readonly<{ status: 'candidate'; grid: CollisionGrid; zones: number }>;

/** Projects a journal into a static grid and masks coverage affected by unseen zones. */
export function buildCandidateScene(
  assets: StaticAssets,
  journal: SceneJournalSnapshot,
  origin: Readonly<{ x: number; z: number }>,
  level: number,
): CandidateSceneResult {
  return buildCandidate(assets, journal, origin, level);
}

/** Models removal only; this hypothetical grid is never authorization for movement. */
export function buildCandidateWithoutLocation(
  assets: StaticAssets,
  journal: SceneJournalSnapshot,
  origin: Readonly<{ x: number; z: number }>,
  level: number,
  location: SceneLocation,
): CandidateSceneResult {
  return buildCandidate(assets, journal, origin, level, location);
}

/** Replays the same scene with at most one explicitly observed placement omitted. */
function buildCandidate(
  assets: StaticAssets,
  journal: SceneJournalSnapshot,
  origin: Readonly<{ x: number; z: number }>,
  level: number,
  omitted?: SceneLocation,
): CandidateSceneResult {
  if (journal.status !== 'available') return { status: 'unknown', reason: 'journal-unavailable' };
  if (assets.origin.x !== origin.x || assets.origin.z !== origin.z)
    return { status: 'unknown', reason: 'invalid' };
  if (
    journal.level !== level ||
    journal.centerZone.x < origin.x ||
    journal.centerZone.z < origin.z ||
    journal.centerZone.x + 8 > origin.x + 64 ||
    journal.centerZone.z + 8 > origin.z + 64
  )
    return { status: 'unknown', reason: 'invalid' };
  try {
    const observed = observeLocations(assets, journal, origin, level);
    if (observed.status !== 'observed') return { status: 'unknown', reason: observed.reason };
    const { zones, zoneMap } = observed;
    let replayLocations = observed.locations;
    if (omitted) {
      const matches = replayLocations.filter(
        (item) =>
          item.id === omitted.id &&
          item.x === omitted.x &&
          item.z === omitted.z &&
          item.level === omitted.level &&
          item.shape === omitted.shape &&
          item.rotation === omitted.rotation,
      );
      if (matches.length !== 1) return { status: 'unknown', reason: 'invalid' };
      replayLocations = replayLocations.filter((item) => item !== matches[0]);
    }
    const placements = new Map<string, Array<NeighborRegion['placements'][number]>>();
    for (const region of assets.regions) {
      const key = `${region.dx}:${region.dz}`;
      placements.set(
        key,
        region.placements.filter((p) => {
          const x = origin.x + region.dx * 64 + p.x;
          const z = origin.z + region.dz * 64 + p.z;
          return (
            p.level !== level || !zoneMap.has(`${Math.floor(x / 8) * 8}:${Math.floor(z / 8) * 8}`)
          );
        }),
      );
    }
    for (const loc of replayLocations) {
      const dx = Math.floor((loc.x - origin.x) / 64);
      const dz = Math.floor((loc.z - origin.z) / 64);
      const list = placements.get(`${dx}:${dz}`);
      if (!list) throw new Error('REGION_UNAVAILABLE');
      list.push({ ...loc, x: loc.x - origin.x - dx * 64, z: loc.z - origin.z - dz * 64 });
    }
    const regions = assets.regions.map((region) => ({
      ...region,
      placements: placements.get(`${region.dx}:${region.dz}`) ?? [],
    }));
    const grid = buildCoveredCollisionGrid(regions, assets.definitions, level);
    const coverage = calculateCandidateCoverage(
      origin,
      level,
      regions,
      zones,
      assets.maximumFootprint,
    );
    for (let x = 0; x < 64; x++)
      for (let z = 0; z < 64; z++) {
        const at = x * 64 + z;
        const absoluteX = origin.x + x;
        const absoluteZ = origin.z + z;
        if (
          coverage.unavailable[at] ||
          absoluteX < journal.centerZone.x ||
          absoluteX >= journal.centerZone.x + 8 ||
          absoluteZ < journal.centerZone.z ||
          absoluteZ >= journal.centerZone.z + 8
        )
          grid.blocked[at] = 1;
      }
    return { status: 'candidate', grid, zones: zones.length };
  } catch {
    return { status: 'unknown', reason: 'invalid' };
  }
}
