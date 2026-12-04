import { activeZoneWindow } from './active-zone-window.ts';
import { ZoneDecoder } from '../protocol/zone-decoder.ts';
import type { ZoneEvent } from '../protocol/zone-decoder.ts';
import type { ServerPacket } from '../protocol/packet-stream.ts';
import type { PositionObservation } from '../state/position.ts';

/** A later player update is recorded as a candidate boundary, not automatically trusted. */
export type SceneJournalEvent =
  | ZoneEvent
  | Readonly<{ kind: 'player-update-boundary' }>
  | Readonly<{
      kind: 'zone-window-shift';
      from: Readonly<{ x: number; z: number }>;
      to: Readonly<{ x: number; z: number }>;
    }>;
/** Ordered scene events from one build area; availability does not imply reconciled collision. */
export type SceneJournalSnapshot =
  | Readonly<{ status: 'unknown' | 'stale' }>
  | Readonly<{
      status: 'available';
      origin: Readonly<{ x: number; z: number }>;
      centerZone: Readonly<{ x: number; z: number }>;
      level: number;
      events: readonly SceneJournalEvent[];
    }>;
const relevant = new Set([
  'UPDATE_ZONE_FULL_FOLLOWS',
  'UPDATE_ZONE_PARTIAL_FOLLOWS',
  'UPDATE_ZONE_PARTIAL_ENCLOSED',
  'P_LOCMERGE',
  'LOC_ANIM',
  'LOC_ADD_CHANGE',
  'LOC_DEL',
  'OBJ_DEL',
  'OBJ_REVEAL',
  'OBJ_COUNT',
  'OBJ_ADD',
  'MAP_PROJANIM',
  'MAP_ANIM',
]);

/** Captures ordered collision-relevant updates from a single connected session. */
export class SceneJournal {
  private origin: Readonly<{ x: number; z: number }> | null = null;
  private level: number | null = null;
  private centerZone: Readonly<{ x: number; z: number }> | null = null;
  private decoder: ZoneDecoder | null = null;
  private readonly events: SceneJournalEvent[] = [];
  private invalid = false;
  private changes = 0;
  private disconnected = false;
  private readonly limit: number;

  /** Sets a hard bound on retained scene events. */
  constructor(limit = 10000) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100000)
      throw new Error('INVALID_SCENE_JOURNAL_LIMIT');
    this.limit = limit;
  }

  /** Records a complete packet after the session has applied its player update. */
  accept(packet: ServerPacket, position: PositionObservation): void {
    if (this.disconnected) return;
    if (packet.name === 'REBUILD_NORMAL') {
      this.rebuild(packet.payload);
      return;
    }
    if (this.invalid || !this.origin) return;
    if (packet.name === 'PLAYER_INFO') {
      if (position.status !== 'known') return;
      const centerZone = {
        x: Math.floor(position.tile.x / 8) * 8,
        z: Math.floor(position.tile.z / 8) * 8,
      };
      // A level change or a jump of more than one zone (a ladder, stair or teleport) makes the
      // server send every active zone again without a rebuild, so it starts a new epoch in the same
      // build area: earlier events are dropped and the refresh evidence must be gathered again.
      if (
        (this.level !== null && this.level !== position.tile.level) ||
        (this.centerZone !== null &&
          (Math.abs(this.centerZone.x - centerZone.x) > 8 ||
            Math.abs(this.centerZone.z - centerZone.z) > 8))
      ) {
        this.level = null;
        this.centerZone = null;
        this.decoder = null;
        this.events.length = 0;
      }
      if (
        this.centerZone !== null &&
        (this.centerZone.x !== centerZone.x || this.centerZone.z !== centerZone.z)
      ) {
        try {
          activeZoneWindow(this.origin, centerZone, position.tile.level);
          this.append({ kind: 'zone-window-shift', from: this.centerZone, to: centerZone });
        } catch {
          this.invalidate();
          return;
        }
      }
      this.centerZone = centerZone;
      if (!this.decoder) {
        this.level = position.tile.level;
        try {
          this.decoder = new ZoneDecoder(this.origin.x, this.origin.z, this.level);
        } catch {
          this.invalidate();
          return;
        }
      }
      this.append({ kind: 'player-update-boundary' });
      return;
    }
    if (!relevant.has(packet.name)) return;
    if (packet.name === 'LOC_ANIM') {
      this.invalidate();
      return;
    }
    if (!this.decoder) {
      this.invalidate();
      return;
    }
    try {
      for (const event of this.decoder.apply(packet)) {
        if (event.kind === 'unsupported-timed-change' || event.kind === 'rebuild') {
          this.invalidate();
          return;
        }
        this.append(event);
        if (event.kind === 'reset' || event.kind === 'location') this.changes++;
      }
    } catch {
      this.invalidate();
    }
  }

  /** Starts a new epoch only when a valid build-area packet is observed. */
  private rebuild(payload: Uint8Array): void {
    this.origin = null;
    this.level = null;
    this.centerZone = null;
    this.decoder = null;
    this.events.length = 0;
    this.invalid = false;
    if (payload.length !== 4) {
      this.invalidate();
      return;
    }
    const x = (((payload[0] ?? 0) << 8) | (payload[1] ?? 0)) * 8 - 48;
    const z = (((payload[2] ?? 0) << 8) | (payload[3] ?? 0)) * 8 - 48;
    if (x < 0 || z < 0 || x + 103 > 16383 || z + 103 > 16383) {
      this.invalidate();
      return;
    }
    this.origin = { x, z };
  }

  /** Rejects an incomplete history rather than silently discarding earlier events. */
  private append(event: SceneJournalEvent): void {
    if (this.events.length >= this.limit) {
      this.invalidate();
      return;
    }
    this.events.push(event);
  }

  /** Marks the current epoch unusable until a later rebuild. */
  invalidate(): void {
    this.invalid = true;
  }

  /** Permanently invalidates collection after session continuity is lost. */
  disconnect(): void {
    this.disconnected = true;
    this.invalidate();
  }

  /** Counts collision-relevant zone changes seen so far; it never decreases. */
  get changeCount(): number {
    return this.changes;
  }

  /** Reports whether continuity for the current epoch has been lost. */
  get isInvalid(): boolean {
    return this.invalid || this.disconnected;
  }

  /** Returns an independent ordered copy, never a claim that the world is fully known. */
  snapshot(): SceneJournalSnapshot {
    if (this.invalid || this.disconnected) return { status: 'stale' };
    if (!this.origin || !this.centerZone || this.level === null || !this.decoder)
      return { status: 'unknown' };
    return {
      status: 'available',
      origin: { ...this.origin },
      centerZone: { ...this.centerZone },
      level: this.level,
      events: this.events.map((event) => {
        if (event.kind === 'reset') return { kind: 'reset', zone: { ...event.zone } };
        if (event.kind === 'location') return { kind: 'location', change: { ...event.change } };
        if (event.kind === 'zone-window-shift')
          return { kind: 'zone-window-shift', from: { ...event.from }, to: { ...event.to } };
        return { ...event };
      }),
    };
  }
}
