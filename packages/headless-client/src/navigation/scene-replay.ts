import { ZoneProjection } from './zone-projection.ts';
import type { SceneLocation, ZoneAddress } from './zone-projection.ts';
import type { SceneJournalSnapshot } from './scene-journal.ts';

/** A candidate projection is an interpretation, not a verified current collision snapshot. */
export type SceneReplayResult =
  | Readonly<{ status: 'unknown'; reason: 'journal-unavailable' | 'incomplete' | 'invalid' }>
  | Readonly<{ status: 'candidate'; locations: readonly SceneLocation[] }>;

/** Replays ordered zone events and candidate boundaries over one supplied static baseline. */
export function replaySceneJournal(
  journal: SceneJournalSnapshot,
  baseline: readonly SceneLocation[],
  zones: readonly ZoneAddress[],
): SceneReplayResult {
  if (journal.status !== 'available') return { status: 'unknown', reason: 'journal-unavailable' };
  if (
    zones.some(
      (zone) =>
        zone.level !== journal.level ||
        zone.x < journal.origin.x ||
        zone.z < journal.origin.z ||
        zone.x + 8 > journal.origin.x + 104 ||
        zone.z + 8 > journal.origin.z + 104,
    )
  )
    return { status: 'unknown', reason: 'invalid' };
  try {
    const projection = new ZoneProjection(baseline, zones);
    for (const event of journal.events) {
      if (event.kind === 'reset') projection.reset(event.zone);
      else if (event.kind === 'location') projection.apply(event.change);
      else if (event.kind === 'player-update-boundary') projection.confirmBoundary();
      else if (event.kind !== 'zone-window-shift') return { status: 'unknown', reason: 'invalid' };
    }
    const locations = projection.snapshot();
    return locations
      ? { status: 'candidate', locations }
      : { status: 'unknown', reason: 'incomplete' };
  } catch {
    return { status: 'unknown', reason: 'invalid' };
  }
}
