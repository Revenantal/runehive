// Adapted from LocType.decode in the pinned LostCity web client, commit
// 7d6ca61abda277cfed87d542e9e4aa3fe383b38d. See ../../LOSTCITY-LICENSE.
import type { LocationCollision } from './collision-grid.ts';

/** Text the ordinary client shows for a location: its name and up to five numbered options. */
export type LocationLabel = Readonly<{
  name: string | null;
  options: readonly (string | null)[];
}>;

/** Holds validated bounds for client location records without interpreting their text. */
export class LocationCollisionIndex {
  private readonly data: Uint8Array;
  private readonly offsets: Uint32Array;

  /** Indexes every record once so collision dimensions can be bounded efficiently. */
  constructor(index: Uint8Array, data: Uint8Array) {
    if (
      !(index instanceof Uint8Array) ||
      !(data instanceof Uint8Array) ||
      index.length < 2 ||
      data.length < 2
    )
      throw new Error('INVALID_LOCATION_CONFIG');
    const count = ((index[0] ?? 0) << 8) | (index[1] ?? 0);
    if (index.length !== 2 + count * 2) throw new Error('INVALID_LOCATION_INDEX');
    this.offsets = new Uint32Array(count + 1);
    let at = 2;
    for (let i = 0; i < count; i++) {
      this.offsets[i] = at;
      const length = ((index[2 + i * 2] ?? 0) << 8) | (index[3 + i * 2] ?? 0);
      at += length;
      if (length === 0 || at > data.length) throw new Error('TRUNCATED_LOCATION_CONFIG');
    }
    this.offsets[count] = at;
    this.data = Uint8Array.from(data);
  }

  /** Number of records described by the verified index. */
  get count(): number {
    return this.offsets.length - 1;
  }

  /** Decodes one record's collision fields without retaining descriptions or options. */
  get(id: number): LocationCollision {
    if (!Number.isSafeInteger(id) || id < 0 || id >= this.count)
      throw new Error('INVALID_LOCATION_INDEX');
    const start = this.offsets[id];
    const end = this.offsets[id + 1];
    if (start === undefined || end === undefined) throw new Error('INVALID_LOCATION_INDEX');
    return parseLocation(this.data, start, end).collision;
  }

  /** Decodes the name and options an ordinary client would show for one record. */
  label(id: number): LocationLabel {
    if (!Number.isSafeInteger(id) || id < 0 || id >= this.count)
      throw new Error('INVALID_LOCATION_INDEX');
    const start = this.offsets[id];
    const end = this.offsets[id + 1];
    if (start === undefined || end === undefined) throw new Error('INVALID_LOCATION_INDEX');
    return parseLocation(this.data, start, end).label;
  }
}

/** Decodes one indexed client location record's collision fields. */
export function decodeLocationCollision(
  index: Uint8Array,
  data: Uint8Array,
  id: number,
): LocationCollision {
  return new LocationCollisionIndex(index, data).get(id);
}

/** Reads one bounded record from a prevalidated index. */
function parseLocation(
  data: Uint8Array,
  start: number,
  end: number,
): Readonly<{ collision: LocationCollision; label: LocationLabel }> {
  let name: string | null = null;
  const options: Array<string | null> = [null, null, null, null, null];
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
  /** Reads a newline-terminated client string as Latin-1 text. */
  function string(): string {
    let text = '';
    for (let value = byte(); value !== 10; value = byte()) text += String.fromCharCode(value);
    return text;
  }
  let width = 1;
  let lengthValue = 1;
  let blockwalk = true;
  let activeOpcode: number | null = null;
  let explicitActive = false;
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
      const text = string();
      if (opcode === 2) name = text;
      if (opcode >= 30) hasActions = true;
      if (opcode >= 30 && opcode < 35)
        options[opcode - 30] = text.toLowerCase() === 'hidden' ? null : text;
    } else if (opcode === 14) width = byte();
    else if (opcode === 15) lengthValue = byte();
    else if (opcode === 17) blockwalk = false;
    else if (opcode === 19) {
      activeOpcode = byte();
      if (activeOpcode === 1) explicitActive = true;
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
    collision: {
      width,
      length: lengthValue,
      blockwalk: breakRoutefinding ? false : blockwalk,
      active:
        activeOpcode === null
          ? (hasModels && (implicitShape || firstShape === 10)) || hasActions
          : explicitActive,
    },
    label: { name, options },
  };
}
