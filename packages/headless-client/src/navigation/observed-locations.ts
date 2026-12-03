import { replaySceneJournal } from './scene-replay.ts';
import { activeZoneWindow } from './active-zone-window.ts';
import type { StaticAssets } from './client-assets.ts';
import type { SceneJournalSnapshot } from './scene-journal.ts';
import type { SceneLocation, ZoneAddress } from './zone-projection.ts';

/** Locations observed in refreshed zones only, after replaying ordered updates over static data. */
export type ObservedLocationsResult =
  | Readonly<{ status: 'unknown'; reason: 'coverage-incomplete' | 'invalid' }>
  | Readonly<{
      status: 'observed';
      zones: readonly ZoneAddress[];
      zoneMap: ReadonlyMap<string, ZoneAddress>;
      locations: readonly SceneLocation[];
    }>;

/** Replays a journal over the static baseline of its refreshed zones; coverage is the caller's concern. */
export function observeLocations(
  assets: StaticAssets,
  journal: Extract<SceneJournalSnapshot, { status: 'available' }>,
  origin: Readonly<{ x: number; z: number }>,
  level: number,
): ObservedLocationsResult {
  try {
    const zoneMap = new Map<string, ZoneAddress>();
    const active = journal.events.some((event) => event.kind === 'zone-window-shift')
      ? new Set(
          activeZoneWindow(journal.origin, journal.centerZone, level).map(
            (zone) => `${zone.x}:${zone.z}`,
          ),
        )
      : null;
    for (const event of journal.events)
      if (event.kind === 'reset') {
        const key = `${event.zone.x}:${event.zone.z}`;
        if (!active || active.has(key)) zoneMap.set(key, event.zone);
      }
    const zones = [...zoneMap.values()];
    if (!zones.length) return { status: 'unknown', reason: 'coverage-incomplete' };
    const baseline: SceneLocation[] = [];
    const seen = new Set<string>();
    for (const region of assets.regions) {
      const offset = `${region.dx}:${region.dz}`;
      if (seen.has(offset)) throw new Error('DUPLICATE_REGION');
      seen.add(offset);
      for (const p of region.placements) {
        const x = origin.x + region.dx * 64 + p.x;
        const z = origin.z + region.dz * 64 + p.z;
        const key = `${Math.floor(x / 8) * 8}:${Math.floor(z / 8) * 8}`;
        if (p.level === level && zoneMap.has(key)) baseline.push({ ...p, x, z });
      }
    }
    const replay = replaySceneJournal(journal, baseline, zones);
    if (replay.status !== 'candidate')
      return {
        status: 'unknown',
        reason: replay.reason === 'incomplete' ? 'coverage-incomplete' : 'invalid',
      };
    return { status: 'observed', zones, zoneMap, locations: replay.locations };
  } catch {
    return { status: 'unknown', reason: 'invalid' };
  }
}
