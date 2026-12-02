import type { ServerPacket } from '../protocol/packet-stream.ts';
import { ZONE_OPERATIONS } from '../protocol/zone-decoder.ts';
import type { Freshness } from './evidence.ts';
import type { PositionObservation, Tile } from './position.ts';

/** One item stack lying on a tile, as the server last reported it. */
export type ObservedGroundItem = Readonly<{ item: number; count: number; tile: Tile }>;
/**
 * Ground items in the zones the server currently keeps in sync with the character. `unknown`
 * means not observed or not followable, which is not the same as "nothing on the ground".
 */
export type GroundItemsView = Readonly<{ status: Freshness; items: readonly ObservedGroundItem[] }>;

type Stack = { item: number; count: number };
type Header = Readonly<{ x: number; z: number }>;
/** The server keeps the zones within this many zones of the character's own zone in sync. */
const ZONE_RADIUS = 3;
/** A hard bound on remembered stacks; exceeding it makes the view unknown. */
const STACK_LIMIT = 20000;
const BUILD_AREA = 104;

/** Tracks ground items as the ordinary client does, limited to zones the server keeps current. */
export class GroundItemTracker {
  private origin: Header | null = null;
  private cursor: Header | null = null;
  private selfSlot = -1;
  private readonly tiles = new Map<string, { tile: Tile; stacks: Stack[] }>();
  private readonly synced = new Set<string>();
  private total = 0;
  private broken = false;
  private stale = false;
  private seen = false;

  /** Applies one framed packet; an unfollowable zone update makes the view unknown for good. */
  apply(packet: ServerPacket, position: PositionObservation): void {
    if (this.broken) return;
    try {
      this.dispatch(packet, position);
    } catch {
      this.broken = true;
      this.tiles.clear();
      this.synced.clear();
    }
  }

  /** Marks the view as no longer current (disconnect or protocol failure). */
  invalidate(): void {
    this.stale = true;
  }

  /** Returns a copy of the items in zones currently kept in sync, with freshness. */
  snapshot(position: PositionObservation): GroundItemsView {
    if (this.broken || !this.seen) return { status: 'unknown', items: [] };
    if (position.status !== 'known') return { status: this.stale ? 'stale' : 'unknown', items: [] };
    const zoneX = Math.floor(position.tile.x / 8);
    const zoneZ = Math.floor(position.tile.z / 8);
    const items: ObservedGroundItem[] = [];
    for (const { tile, stacks } of this.tiles.values()) {
      if (tile.level !== position.tile.level) continue;
      const zx = Math.floor(tile.x / 8);
      const zz = Math.floor(tile.z / 8);
      if (Math.abs(zx - zoneX) > ZONE_RADIUS || Math.abs(zz - zoneZ) > ZONE_RADIUS) continue;
      if (!this.synced.has(this.zoneKey(tile.level, zx, zz))) continue;
      for (const stack of stacks)
        items.push({ item: stack.item, count: stack.count, tile: { ...tile } });
    }
    items.sort((a, b) => a.tile.x - b.tile.x || a.tile.z - b.tile.z || a.item - b.item);
    return { status: this.stale ? 'stale' : 'known', items };
  }

  /** Routes one packet to the matching zone or object handler. */
  private dispatch(packet: ServerPacket, position: PositionObservation): void {
    const { name, payload } = packet;
    if (name === 'REBUILD_NORMAL') {
      if (payload.length !== 4) throw new Error('INVALID_REGION_UPDATE');
      const x = (((payload[0] ?? 0) << 8) | (payload[1] ?? 0)) * 8 - 48;
      const z = (((payload[2] ?? 0) << 8) | (payload[3] ?? 0)) * 8 - 48;
      if (x < 0 || z < 0 || x + 103 > 16383 || z + 103 > 16383) throw new Error('INVALID_REGION');
      this.origin = { x, z };
      this.cursor = null;
      this.tiles.clear();
      this.synced.clear();
      this.total = 0;
      this.seen = true;
      return;
    }
    if (name === 'PLAYER_INFO') {
      this.prune(position);
      return;
    }
    if (name === 'UPDATE_PID') {
      this.selfSlot = ((payload[0] ?? 0) << 8) | (payload[1] ?? 0);
      return;
    }
    if (name === 'UPDATE_ZONE_PARTIAL_FOLLOWS' || name === 'UPDATE_ZONE_FULL_FOLLOWS') {
      if (payload.length !== 2) throw new Error('INVALID_HEADER');
      this.cursor = this.header(payload);
      if (name === 'UPDATE_ZONE_FULL_FOLLOWS') this.resetZone(this.cursor, this.level(position));
      return;
    }
    if (name === 'UPDATE_ZONE_PARTIAL_ENCLOSED') {
      const header = this.header(payload);
      let offset = 2;
      while (offset < payload.length) {
        const opcode = payload[offset++];
        const definition = opcode === undefined ? undefined : ZONE_OPERATIONS.get(opcode);
        if (!definition || offset + definition.length > payload.length)
          throw new Error('INVALID_OPERATION');
        this.operation(
          definition.name,
          payload.subarray(offset, offset + definition.length),
          header,
          this.level(position),
        );
        offset += definition.length;
      }
      this.cursor = header;
      return;
    }
    if (name.startsWith('OBJ_')) {
      if (!this.cursor) throw new Error('NO_ZONE');
      this.operation(name, payload, this.cursor, this.level(position));
    }
  }

  /**
   * Forgets zones outside the window the server keeps in sync (or on another level). The server
   * unloads such zones and sends a full update when they return, so nothing there stays current.
   */
  private prune(position: PositionObservation): void {
    if (position.status !== 'known') return;
    const zoneX = Math.floor(position.tile.x / 8);
    const zoneZ = Math.floor(position.tile.z / 8);
    const inside = (level: number, zx: number, zz: number): boolean =>
      level === position.tile.level &&
      Math.abs(zx - zoneX) <= ZONE_RADIUS &&
      Math.abs(zz - zoneZ) <= ZONE_RADIUS;
    for (const key of [...this.synced]) {
      const [level, zx, zz] = key.split(',').map(Number) as [number, number, number];
      if (!inside(level, zx, zz)) this.synced.delete(key);
    }
    for (const [key, entry] of this.tiles) {
      const { level, x, z } = entry.tile;
      if (!inside(level, Math.floor(x / 8), Math.floor(z / 8))) {
        this.total -= entry.stacks.length;
        this.tiles.delete(key);
      }
    }
  }

  /** Validates a zone header against the build area and returns its local origin. */
  private header(payload: Uint8Array): Header {
    const x = payload[0];
    const z = payload[1];
    if (!this.origin || x === undefined || z === undefined || x >= BUILD_AREA || z >= BUILD_AREA)
      throw new Error('INVALID_HEADER');
    return { x, z };
  }

  /** Requires a known character level, which zone updates apply to. */
  private level(position: PositionObservation): number {
    if (position.status !== 'known') throw new Error('LEVEL_UNKNOWN');
    return position.tile.level;
  }

  /** Forgets one zone's items and marks it synced, as a full zone update replaces its contents. */
  private resetZone(header: Header, level: number): void {
    const origin = this.origin as Header;
    const zx = Math.floor((origin.x + header.x) / 8);
    const zz = Math.floor((origin.z + header.z) / 8);
    for (const [key, entry] of this.tiles) {
      if (
        entry.tile.level === level &&
        Math.floor(entry.tile.x / 8) === zx &&
        Math.floor(entry.tile.z / 8) === zz
      ) {
        this.total -= entry.stacks.length;
        this.tiles.delete(key);
      }
    }
    this.synced.add(this.zoneKey(level, zx, zz));
  }

  /** Applies one object operation exactly as the ordinary client does; others are skipped. */
  private operation(name: string, payload: Uint8Array, header: Header, level: number): void {
    if (!name.startsWith('OBJ_')) return;
    const origin = this.origin as Header;
    const pos = payload[0] ?? 0;
    const lx = header.x + ((pos >> 4) & 7);
    const lz = header.z + (pos & 7);
    if (lx >= BUILD_AREA || lz >= BUILD_AREA) throw new Error('INVALID_OPERATION');
    const tile = { x: origin.x + lx, z: origin.z + lz, level };
    const key = `${level},${tile.x},${tile.z}`;
    const short = (at: number): number => ((payload[at] ?? 0) << 8) | (payload[at + 1] ?? 0);
    const entry = this.tiles.get(key);
    if (name === 'OBJ_ADD' || name === 'OBJ_REVEAL') {
      if (name === 'OBJ_REVEAL' && short(5) === this.selfSlot) return;
      if (this.total >= STACK_LIMIT) throw new Error('TOO_MANY_ITEMS');
      const stack = { item: short(1), count: short(3) };
      if (entry) entry.stacks.push(stack);
      else this.tiles.set(key, { tile, stacks: [stack] });
      this.total++;
    } else if (name === 'OBJ_DEL') {
      if (!entry) return;
      const at = entry.stacks.findIndex((stack) => stack.item === (short(1) & 0x7fff));
      if (at >= 0) {
        entry.stacks.splice(at, 1);
        this.total--;
      }
      if (entry.stacks.length === 0) this.tiles.delete(key);
    } else if (name === 'OBJ_COUNT') {
      const stack = entry?.stacks.find(
        (candidate) => candidate.item === (short(1) & 0x7fff) && candidate.count === short(3),
      );
      if (stack) stack.count = short(5);
    }
  }

  /** A stable key for one zone on one level. */
  private zoneKey(level: number, zoneX: number, zoneZ: number): string {
    return `${level},${zoneX},${zoneZ}`;
  }
}
