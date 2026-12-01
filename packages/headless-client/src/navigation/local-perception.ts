import type { MovementPerceptionCoverage } from './movement-scene.ts';
import type { SceneFreshness } from './scene-freshness.ts';
import type { PositionObservation } from '../state/position.ts';

/** Chebyshev tile radius around the observed player treated as locally perceived. */
export const localPerceptionRadius = 12;

/**
 * Describes only a bounded square around the latest observed position as perceived.
 * This is a fixed local-view assumption, not discovered-map memory or proof of visibility.
 */
export function localPerception(
  freshness: SceneFreshness,
  origin: Readonly<{ x: number; z: number }>,
  position: PositionObservation,
): MovementPerceptionCoverage | null {
  if (position.status !== 'known') return null;
  const localX = position.tile.x - origin.x;
  const localZ = position.tile.z - origin.z;
  if (localX < 0 || localX >= 64 || localZ < 0 || localZ >= 64) return null;
  const observed = new Uint8Array(4096);
  const radius = localPerceptionRadius;
  for (let x = Math.max(0, localX - radius); x <= Math.min(63, localX + radius); x++)
    for (let z = Math.max(0, localZ - radius); z <= Math.min(63, localZ + radius); z++)
      observed[x * 64 + z] = 1;
  const ticket = freshness.commitCapture(freshness.beginCapture(), true);
  if (!ticket) return null;
  return { origin, level: position.tile.level, observed, ticket };
}
