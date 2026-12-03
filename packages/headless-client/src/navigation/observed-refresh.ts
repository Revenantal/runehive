import type { SceneVerifier } from './movement-scene.ts';
import { ActiveZoneRefresh } from './active-zone-refresh.ts';

/** Checks one narrow refresh pattern, not server-state freshness or perception. */
export const hasObservedRefreshEvidence: SceneVerifier = (candidate, journal) => {
  if (!candidate || candidate.status !== 'candidate' || !journal || journal.status !== 'available')
    return false;
  try {
    const refresh = new ActiveZoneRefresh(journal.origin, journal.centerZone, journal.level);
    for (const event of journal.events) {
      if (event.kind === 'reset') refresh.reset(event.zone);
      else if (event.kind === 'location') refresh.change(event.change);
      else if (event.kind === 'player-update-boundary') refresh.boundary();
      else return false;
    }
    return refresh.isFresh(candidate.zones);
  } catch {
    return false;
  }
};
