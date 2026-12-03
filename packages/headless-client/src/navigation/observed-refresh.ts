import type { SceneVerifier } from './movement-scene.ts';
import { activeZoneWindow } from './active-zone-window.ts';

/** Checks one narrow refresh pattern, not server-state freshness or perception. */
export const hasObservedRefreshEvidence: SceneVerifier = (candidate, journal) => {
  if (!candidate || candidate.status !== 'candidate' || !journal || journal.status !== 'available')
    return false;
  let expected: Set<string>;
  try {
    expected = new Set(
      activeZoneWindow(journal.origin, journal.centerZone, journal.level).map(
        (zone) => `${zone.x}:${zone.z}`,
      ),
    );
  } catch {
    return false;
  }
  const seen = new Set<string>();
  let lastChange = -1;
  let lastBoundary = -1;
  for (let i = 0; i < journal.events.length; i++) {
    const event = journal.events[i];
    if (!event) return false;
    if (event.kind === 'reset') {
      if (event.zone.level !== journal.level) return false;
      seen.add(`${event.zone.x}:${event.zone.z}`);
      lastChange = i;
    } else if (event.kind === 'location') lastChange = i;
    else if (event.kind === 'player-update-boundary') lastBoundary = i;
    else return false;
  }
  return (
    candidate.zones === expected.size &&
    seen.size === expected.size &&
    [...expected].every((key) => seen.has(key)) &&
    lastBoundary > lastChange
  );
};
