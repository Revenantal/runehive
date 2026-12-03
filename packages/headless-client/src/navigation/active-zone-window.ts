import type { ZoneAddress } from './zone-projection.ts';

/** Computes the pinned client's candidate active-zone window without asserting server freshness. */
export function activeZoneWindow(
  origin: Readonly<{ x: number; z: number }>,
  center: Readonly<{ x: number; z: number }>,
  level: number,
): readonly ZoneAddress[] {
  const coordinates = [origin.x, origin.z, center.x, center.z];
  if (
    !coordinates.every(Number.isSafeInteger) ||
    coordinates.some((value) => value < 0 || value % 8 !== 0) ||
    origin.x + 103 > 16383 ||
    origin.z + 103 > 16383 ||
    center.x < origin.x ||
    center.z < origin.z ||
    center.x + 8 > origin.x + 104 ||
    center.z + 8 > origin.z + 104 ||
    !Number.isInteger(level) ||
    level < 0 ||
    level > 3
  )
    throw new Error('INVALID_ACTIVE_ZONE_WINDOW');
  const zones: ZoneAddress[] = [];
  for (let dx = -3; dx <= 3; dx++)
    for (let dz = -3; dz <= 3; dz++) {
      const x = center.x + dx * 8;
      const z = center.z + dz * 8;
      if (x >= origin.x && z >= origin.z && x + 8 <= origin.x + 104 && z + 8 <= origin.z + 104)
        zones.push({ x, z, level });
    }
  return zones;
}
