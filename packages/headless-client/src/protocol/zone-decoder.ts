import type { PacketDefinition, ServerPacket } from './packet-stream.ts';
import { SERVER_PACKETS } from './server-packets.ts';
import type { LocationChange, ZoneAddress } from '../navigation/zone-projection.ts';

/** Collision-relevant events extracted from ordinary-client zone packets. */
export type ZoneEvent =
  | Readonly<{ kind: 'reset'; zone: ZoneAddress }>
  | Readonly<{ kind: 'location'; change: LocationChange }>
  | Readonly<{ kind: 'unsupported-timed-change' }>
  | Readonly<{ kind: 'rebuild' }>;
const operationNames = new Set([
  'P_LOCMERGE',
  'LOC_ANIM',
  'OBJ_DEL',
  'OBJ_REVEAL',
  'LOC_ADD_CHANGE',
  'MAP_PROJANIM',
  'LOC_DEL',
  'OBJ_COUNT',
  'MAP_ANIM',
  'OBJ_ADD',
]);
/** The framed zone operations by opcode, shared with other zone-aware trackers. */
export const ZONE_OPERATIONS: ReadonlyMap<number, PacketDefinition> = new Map(
  [...SERVER_PACKETS].filter(([, info]) => operationNames.has(info.name)),
);

/** Decodes zone headers and location changes for one fixed build area and level. */
export class ZoneDecoder {
  private origin: Readonly<{ x: number; z: number }> | null = null;
  private failed = false;
  private readonly baseX: number;
  private readonly baseZ: number;
  private readonly level: number;

  /** Fixes the build-area origin and level; rebuilds require a new decoder. */
  constructor(baseX: number, baseZ: number, level: number) {
    if (
      !Number.isSafeInteger(baseX) ||
      !Number.isSafeInteger(baseZ) ||
      baseX < 0 ||
      baseZ < 0 ||
      baseX + 103 > 16383 ||
      baseZ + 103 > 16383 ||
      !Number.isInteger(level) ||
      level < 0 ||
      level > 3
    )
      throw new Error('INVALID_BUILD_AREA');
    this.baseX = baseX;
    this.baseZ = baseZ;
    this.level = level;
  }

  /** Decodes one framed packet, permanently failing on invalid zone content. */
  apply(packet: ServerPacket): readonly ZoneEvent[] {
    if (this.failed) throw new Error('ZONE_DECODER_INVALID');
    try {
      return this.decode(packet);
    } catch {
      this.failed = true;
      throw new Error('INVALID_ZONE_PACKET');
    }
  }

  /** Processes the supported zone header and operation forms. */
  private decode(packet: ServerPacket): readonly ZoneEvent[] {
    const { name, payload } = packet;
    if (name === 'REBUILD_NORMAL') {
      this.failed = true;
      return [{ kind: 'rebuild' }];
    }
    if (name === 'UPDATE_ZONE_PARTIAL_FOLLOWS' || name === 'UPDATE_ZONE_FULL_FOLLOWS') {
      if (payload.length !== 2) throw new Error('INVALID_HEADER');
      this.origin = this.header(payload);
      return name === 'UPDATE_ZONE_FULL_FOLLOWS'
        ? [
            {
              kind: 'reset',
              zone: {
                x: this.baseX + this.origin.x,
                z: this.baseZ + this.origin.z,
                level: this.level,
              },
            },
          ]
        : [];
    }
    if (name === 'UPDATE_ZONE_PARTIAL_ENCLOSED') {
      const origin = this.header(payload);
      const events: ZoneEvent[] = [];
      let offset = 2;
      while (offset < payload.length) {
        const opcode = payload[offset++];
        const definition = opcode === undefined ? undefined : ZONE_OPERATIONS.get(opcode);
        if (!definition || definition.length < 0 || offset + definition.length > payload.length)
          throw new Error('INVALID_OPERATION');
        const event = this.operation(
          definition.name,
          payload.subarray(offset, offset + definition.length),
          origin,
        );
        if (event) events.push(event);
        offset += definition.length;
      }
      this.origin = origin;
      return events;
    }
    if (operationNames.has(name)) {
      const definition = [...ZONE_OPERATIONS.values()].find((item) => item.name === name);
      if (!definition || payload.length !== definition.length || !this.origin)
        throw new Error('INVALID_OPERATION');
      const event = this.operation(name, payload, this.origin);
      return event ? [event] : [];
    }
    return [];
  }

  /** Extracts the in-build-area zone origin from a packet header. */
  private header(payload: Uint8Array): Readonly<{ x: number; z: number }> {
    const x = payload[0];
    const z = payload[1];
    if (
      x === undefined ||
      z === undefined ||
      x >= 104 ||
      z >= 104 ||
      (this.baseX + x) % 8 !== 0 ||
      (this.baseZ + z) % 8 !== 0
    )
      throw new Error('INVALID_HEADER');
    return { x, z };
  }

  /** Extracts one supported location change and surfaces timed changes explicitly. */
  private operation(
    name: string,
    payload: Uint8Array,
    origin: Readonly<{ x: number; z: number }>,
  ): ZoneEvent | null {
    if (name !== 'LOC_ADD_CHANGE' && name !== 'LOC_DEL' && name !== 'P_LOCMERGE') return null;
    const pos = payload[0];
    const info = payload[1];
    if (pos === undefined || info === undefined) throw new Error('INVALID_OPERATION');
    const localX = origin.x + ((pos >> 4) & 7);
    const localZ = origin.z + (pos & 7);
    const shape = info >> 2;
    if (localX >= 104 || localZ >= 104 || shape > 22) throw new Error('INVALID_OPERATION');
    if (name === 'P_LOCMERGE') return { kind: 'unsupported-timed-change' };
    const high = payload[2];
    const low = payload[3];
    if (name === 'LOC_ADD_CHANGE' && (high === undefined || low === undefined))
      throw new Error('INVALID_OPERATION');
    return {
      kind: 'location',
      change: {
        x: this.baseX + localX,
        z: this.baseZ + localZ,
        level: this.level,
        shape,
        rotation: info & 3,
        id: name === 'LOC_DEL' ? null : (high ?? 0) * 256 + (low ?? 0),
      },
    };
  }
}
