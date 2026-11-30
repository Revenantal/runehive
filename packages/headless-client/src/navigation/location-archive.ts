import type { Placement } from './collision-grid.ts';

const maxRecords = 100_000;

/** Decodes one region's client location archive, rejecting unsupported records. */
export function decodeLocationArchive(data: Uint8Array): readonly Placement[] {
  if (!(data instanceof Uint8Array)) throw new Error('INVALID_LOCATION_ARCHIVE');
  let offset = 0;
  /** Reads a byte without treating missing data as an archive terminator. */
  function byte(): number {
    const value = data[offset++];
    if (value === undefined) throw new Error('TRUNCATED_LOCATION_ARCHIVE');
    return value;
  }
  /** Reads the archive's unsigned one- or two-byte smart value. */
  function smart(): number {
    const first = byte();
    return first < 128 ? first : ((first << 8) | byte()) - 32768;
  }
  const placements: Placement[] = [];
  let id = -1;
  while (true) {
    const delta = smart();
    if (delta === 0) break;
    id += delta;
    if (id > 65535) throw new Error('INVALID_LOCATION_ID');
    let packed = 0;
    while (true) {
      const positionDelta = smart();
      if (positionDelta === 0) break;
      packed += positionDelta - 1;
      if (packed >= 4 * 4096) throw new Error('INVALID_LOCATION_LEVEL');
      const info = byte();
      const shape = info >> 2;
      if (shape > 22) throw new Error('UNSUPPORTED_LOCATION_SHAPE');
      if (placements.length >= maxRecords) throw new Error('TOO_MANY_LOCATIONS');
      placements.push({
        id,
        level: packed >> 12,
        x: (packed >> 6) & 63,
        z: packed & 63,
        shape,
        rotation: info & 3,
      });
    }
  }
  if (offset !== data.length) throw new Error('TRAILING_LOCATION_ARCHIVE');
  return placements;
}
