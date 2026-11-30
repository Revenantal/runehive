/** A tile observed through the ordinary player protocol. */
export type Tile = Readonly<{ x: number; z: number; level: number }>;

/** The position is usable only while its source session remains valid. */
export type PositionObservation =
  Readonly<{ status: 'known'; tile: Tile }> | Readonly<{ status: 'unknown' | 'stale' }>;

const directions: readonly (readonly [number, number])[] = [
  [-1, 1],
  [0, 1],
  [1, 1],
  [-1, 0],
  [1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

/** Reads a bounded number of high-order bits from a packet. */
class Bits {
  private offset = 0;
  private readonly data: Uint8Array;
  /** Creates a reader over one bounded packet. */
  constructor(data: Uint8Array) {
    this.data = data;
  }
  /** Consumes bits, rejecting a truncated packet. */
  read(count: number): number {
    if (this.offset + count > this.data.length * 8) throw new Error('TRUNCATED_PLAYER_UPDATE');
    let value = 0;
    for (let i = 0; i < count; i++) {
      const byte = this.data[Math.floor(this.offset / 8)] ?? 0;
      value = (value << 1) | ((byte >> (7 - (this.offset % 8))) & 1);
      this.offset++;
    }
    return value;
  }
}

/** Tracks only positions supported by current ordinary-client observations. */
export class PositionTracker {
  private region: Readonly<{ x: number; z: number }> | null = null;
  private current: PositionObservation = { status: 'unknown' };

  /** Applies a region rebuild while preserving an already observed absolute tile. */
  rebuild(payload: Uint8Array): void {
    if (payload.length !== 4) {
      this.invalidate();
      throw new Error('INVALID_REGION_UPDATE');
    }
    const zoneX = ((payload[0] ?? 0) << 8) | (payload[1] ?? 0);
    const zoneZ = ((payload[2] ?? 0) << 8) | (payload[3] ?? 0);
    this.region = { x: (zoneX - 6) * 8, z: (zoneZ - 6) * 8 };
  }

  /** Applies local-player movement only after validating the complete local update. */
  update(payload: Uint8Array): void {
    try {
      this.applyPlayerUpdate(payload);
    } catch (error) {
      this.invalidate();
      throw error;
    }
  }

  /** Decodes a complete local-player update before mutating current position. */
  private applyPlayerUpdate(payload: Uint8Array): void {
    const bits = new Bits(payload);
    if (bits.read(1) === 0) return;
    const type = bits.read(2);
    if (type === 3) {
      const level = bits.read(2);
      const localX = bits.read(7);
      const localZ = bits.read(7);
      bits.read(2);
      this.current = this.region
        ? { status: 'known', tile: { level, x: this.region.x + localX, z: this.region.z + localZ } }
        : { status: 'unknown' };
    } else if (type === 1 || type === 2) {
      const first = bits.read(3);
      const second = type === 2 ? bits.read(3) : null;
      bits.read(1);
      if (this.current.status !== 'known') return;
      const d1 = directions[first];
      const d2 = second === null ? [0, 0] : directions[second];
      if (!d1 || !d2) throw new Error('INVALID_PLAYER_DIRECTION');
      const old = this.current.tile;
      this.current = {
        status: 'known',
        tile: { ...old, x: old.x + d1[0] + (d2[0] ?? 0), z: old.z + d1[1] + (d2[1] ?? 0) },
      };
    }
  }

  /** Invalidates the current session without turning a prior observation into a current fact. */
  invalidate(): void {
    this.region = null;
    this.current = { status: this.current.status === 'unknown' ? 'unknown' : 'stale' };
  }

  /** Returns an immutable position snapshot with its freshness. */
  snapshot(): PositionObservation {
    return this.current.status === 'known'
      ? { status: 'known', tile: { ...this.current.tile } }
      : { ...this.current };
  }
}
