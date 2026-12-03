import type { SceneVerifier } from './movement-scene.ts';
import { ActiveZoneRefresh } from './active-zone-refresh.ts';

/** Checks one narrow refresh pattern, not server-state freshness or perception. */
export const hasObservedRefreshEvidence: SceneVerifier = (candidate, journal) => {
  if (!candidate || candidate.status !== 'candidate' || !journal || journal.status !== 'available')
    return false;
  try {
    const firstShift = journal.events.find((event) => event.kind === 'zone-window-shift');
    let center = firstShift?.from ?? journal.centerZone;
    const refresh = new ActiveZoneRefresh(journal.origin, center, journal.level);
    for (const event of journal.events) {
      if (event.kind === 'reset') refresh.reset(event.zone);
      else if (event.kind === 'location') refresh.change(event.change);
      else if (event.kind === 'player-update-boundary') refresh.boundary();
      else if (event.kind === 'zone-window-shift') {
        if (event.from.x !== center.x || event.from.z !== center.z) return false;
        refresh.shift(event.to);
        center = event.to;
      } else return false;
    }
    return (
      center.x === journal.centerZone.x &&
      center.z === journal.centerZone.z &&
      refresh.isFresh(candidate.zones)
    );
  } catch {
    return false;
  }
};
