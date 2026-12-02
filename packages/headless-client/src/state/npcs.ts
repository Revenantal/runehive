import { Bits } from '../protocol/bit-reader.ts';
import type { Freshness } from './evidence.ts';
import type { Tile } from './position.ts';

/**
 * One NPC the server reported nearby. `index` identifies it while it stays in view; `type` is the
 * server's current NPC type id. `tile` is null when the character's own position was not known
 * when the NPC appeared.
 */
export type ObservedNpc = Readonly<{ index: number; type: number; tile: Tile | null }>;
/** The NPCs currently in view, with freshness. `unknown` means not observed, not "none nearby". */
export type NpcsView = Readonly<{ status: Freshness; npcs: readonly ObservedNpc[] }>;

type Entry = {
  index: number;
  type: number;
  x: number | null;
  z: number | null;
  level: number | null;
};
const DIRECTIONS: readonly (readonly [number, number])[] = [
  [-1, 1],
  [0, 1],
  [1, 1],
  [-1, 0],
  [1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];
const signed5 = (value: number): number => (value > 15 ? value - 32 : value);
// Extended-attribute mask bits of the ordinary client's NPC update, in the order they are read.
const HITMARK2 = 0x1;
const ANIM = 0x2;
const FACE_ENTITY = 0x4;
const SAY = 0x8;
const HITMARK = 0x10;
const CHANGE_TYPE = 0x20;
const SPOT_ANIM = 0x40;
const FACE_SQUARE = 0x80;

/** Reads byte-aligned values from one packet, rejecting a short read. */
class Bytes {
  private at: number;
  private readonly data: Uint8Array;
  /** Starts reading at a byte offset. */
  constructor(data: Uint8Array, at: number) {
    this.data = data;
    this.at = at;
  }
  /** Reads `count` bytes as one big-endian number. */
  number(count: number): number {
    if (this.at + count > this.data.length) throw new Error('TRUNCATED_NPC_UPDATE');
    let value = 0;
    for (let i = 0; i < count; i++) value = value * 256 + (this.data[this.at++] ?? 0);
    return value;
  }
  /** Skips a newline-terminated string. */
  skipString(): void {
    while (this.number(1) !== 10) {
      // Scan to the terminator.
    }
  }
  /** Bytes not yet read. */
  get left(): number {
    return this.data.length - this.at;
  }
}

/** Tracks the ordinary client's view of NPCs: visibility, movement and type changes. */
export class NpcTracker {
  private visible: Entry[] = [];
  private seen = false;
  private broken = false;
  private stale = false;

  /** Applies one NPC update atomically; an out-of-sync update makes the view unknown for good. */
  apply(payload: Uint8Array, player: Tile | null): void {
    if (this.broken) return;
    try {
      const bits = new Bits(payload, 'TRUNCATED_NPC_UPDATE');
      const count = bits.read(8);
      if (count > this.visible.length) throw new Error('NPC_VISIBILITY_OUT_OF_SYNC');
      const next: Entry[] = [];
      const withExtended: Entry[] = [];
      for (let i = 0; i < count; i++) {
        const npc = { ...(this.visible[i] as Entry) };
        if (bits.read(1)) {
          const operation = bits.read(2);
          if (operation === 3) continue;
          if (operation === 0) withExtended.push(npc);
          else {
            for (let step = 0; step < (operation === 2 ? 2 : 1); step++) {
              const [dx, dz] = DIRECTIONS[bits.read(3)] as readonly [number, number];
              if (npc.x !== null && npc.z !== null) {
                npc.x += dx;
                npc.z += dz;
              }
            }
            if (bits.read(1)) withExtended.push(npc);
          }
        }
        next.push(npc);
      }
      const indexes = new Set(next.map((npc) => npc.index));
      while (bits.remaining > 21) {
        const index = bits.read(14);
        if (index === 16383) break;
        if (indexes.has(index)) throw new Error('DUPLICATE_NPC_INDEX');
        const type = bits.read(11);
        const dx = signed5(bits.read(5));
        const dz = signed5(bits.read(5));
        bits.read(1); // jump flag
        const npc: Entry = {
          index,
          type,
          x: player ? player.x + dx : null,
          z: player ? player.z + dz : null,
          level: player ? player.level : null,
        };
        if (bits.read(1)) withExtended.push(npc);
        next.push(npc);
        indexes.add(index);
      }
      const bytes = new Bytes(payload, bits.alignedByteOffset);
      for (const npc of withExtended) this.extended(bytes, npc);
      // With extended data every byte must be accounted for; without it, at most the padding of a
      // final partial entry (under 22 bits, which the client's loop also skips) may remain.
      if (withExtended.length > 0 ? bytes.left !== 0 : bytes.left > 2)
        throw new Error('TRAILING_NPC_DATA');
      this.visible = next;
      this.seen = true;
    } catch {
      this.broken = true;
      this.visible = [];
    }
  }

  /** Reads one NPC's extended attributes in the client's order, applying only a type change. */
  private extended(bytes: Bytes, npc: Entry): void {
    const mask = bytes.number(1);
    if (mask & HITMARK2) bytes.number(4);
    if (mask & ANIM) bytes.number(3);
    if (mask & FACE_ENTITY) bytes.number(2);
    if (mask & SAY) bytes.skipString();
    if (mask & HITMARK) bytes.number(4);
    if (mask & CHANGE_TYPE) npc.type = bytes.number(2);
    if (mask & SPOT_ANIM) bytes.number(6);
    if (mask & FACE_SQUARE) bytes.number(4);
  }

  /** Marks the view as no longer current (disconnect or protocol failure). */
  invalidate(): void {
    this.stale = true;
  }

  /** Returns a copy of the NPCs in view, ordered by index, with freshness. */
  snapshot(): NpcsView {
    if (this.broken || !this.seen)
      return { status: this.stale && this.seen && !this.broken ? 'stale' : 'unknown', npcs: [] };
    const npcs = [...this.visible]
      .sort((a, b) => a.index - b.index)
      .map((npc) => ({
        index: npc.index,
        type: npc.type,
        tile:
          npc.x !== null && npc.z !== null && npc.level !== null
            ? { x: npc.x, z: npc.z, level: npc.level }
            : null,
      }));
    return { status: this.stale ? 'stale' : 'known', npcs };
  }
}
