// Adapted from LocType.decode in the pinned LostCity web client, commit
// 7d6ca61abda277cfed87d542e9e4aa3fe383b38d. See ../../LOSTCITY-LICENSE.
import type { LocationCollision } from './collision-grid.ts';

/** Decodes one indexed client location record without interpreting game descriptions or options. */
export function decodeLocationCollision(
  index: Uint8Array,
  data: Uint8Array,
  id: number,
): LocationCollision {
  if (
    !(index instanceof Uint8Array) ||
    !(data instanceof Uint8Array) ||
    index.length < 2 ||
    data.length < 2
  )
    throw new Error('INVALID_LOCATION_CONFIG');
  const count = ((index[0] ?? 0) << 8) | (index[1] ?? 0);
  if (index.length !== 2 + count * 2 || !Number.isSafeInteger(id) || id < 0 || id >= count)
    throw new Error('INVALID_LOCATION_INDEX');
  let start = 2;
  for (let i = 0; i < id; i++) start += ((index[2 + i * 2] ?? 0) << 8) | (index[3 + i * 2] ?? 0);
  const length = ((index[2 + id * 2] ?? 0) << 8) | (index[3 + id * 2] ?? 0);
  const end = start + length;
  if (length === 0 || end > data.length) throw new Error('TRUNCATED_LOCATION_CONFIG');
  let cursor = start;
  /** Reads one byte within the indexed record. */
  function byte(): number {
    if (cursor >= end) throw new Error('TRUNCATED_LOCATION_DEFINITION');
    const value = data[cursor++];
    if (value === undefined) throw new Error('TRUNCATED_LOCATION_DEFINITION');
    return value;
  }
  /** Skips a bounded sequence of record bytes. */
  function skip(length: number): void {
    if (cursor + length > end) throw new Error('TRUNCATED_LOCATION_DEFINITION');
    cursor += length;
  }
  /** Skips a newline-terminated client string. */
  function string(): void {
    while (byte() !== 10) {
      /* Scan without retaining game text. */
    }
  }
  let width = 1;
  let lengthValue = 1;
  let blockwalk = true;
  let activeOpcode: number | null = null;
  let hasModels = false;
  let implicitShape = false;
  let firstShape: number | undefined;
  let hasActions = false;
  let breakRoutefinding = false;
  while (true) {
    const opcode = byte();
    if (opcode === 0) break;
    if (opcode === 1 || opcode === 5) {
      const modelCount = byte();
      hasModels = true;
      implicitShape = opcode === 5;
      firstShape = undefined;
      for (let i = 0; i < modelCount; i++) {
        skip(2);
        if (opcode === 1) {
          const shape = byte();
          if (i === 0) firstShape = shape;
        }
      }
    } else if (opcode === 2 || opcode === 3 || (opcode >= 30 && opcode < 39)) {
      string();
      if (opcode >= 30) hasActions = true;
    } else if (opcode === 14) width = byte();
    else if (opcode === 15) lengthValue = byte();
    else if (opcode === 17) blockwalk = false;
    else if (opcode === 19) {
      if (activeOpcode !== null) throw new Error('AMBIGUOUS_LOCATION_DEFINITION');
      activeOpcode = byte();
    } else if (opcode === 74) breakRoutefinding = true;
    else if ([18, 21, 22, 23, 62, 64, 73].includes(opcode)) {
      /* No retained field or payload. */
    } else if ([28, 29, 39, 69, 75].includes(opcode)) skip(1);
    else if ([24, 60, 65, 66, 67, 68, 70, 71, 72].includes(opcode)) skip(2);
    else if (opcode === 40) skip(byte() * 4);
    else throw new Error('UNKNOWN_LOCATION_OPCODE');
  }
  if (cursor !== end || width < 1 || lengthValue < 1)
    throw new Error('INVALID_LOCATION_DEFINITION');
  return {
    width,
    length: lengthValue,
    blockwalk: breakRoutefinding ? false : blockwalk,
    active:
      activeOpcode === null
        ? (hasModels && (implicitShape || firstShape === 10)) || hasActions
        : activeOpcode === 1,
  };
}
