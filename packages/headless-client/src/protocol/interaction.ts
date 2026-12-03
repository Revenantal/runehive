import { Buffer } from 'node:buffer';
import type { OpcodeCipher } from './packet-stream.ts';

const locationOpcodes = [215, 103, 187, 157, 127] as const;

/** A request for one of the five numbered options of a location at a world anchor. */
export type LocationOption = Readonly<{ x: number; z: number; id: number; option: number }>;

/** Encodes one location option request after validating every field before using the cipher. */
export function encodeLocationOption(cipher: OpcodeCipher, request: LocationOption): Uint8Array {
  const { x, z, id, option } = request;
  if (
    ![x, z, id].every((value) => Number.isSafeInteger(value) && value >= 0 && value <= 0xffff) ||
    !Number.isInteger(option) ||
    option < 1 ||
    option > 5
  )
    throw new Error('INVALID_LOCATION_INTERACTION');
  const opcode = locationOpcodes[option - 1];
  if (opcode === undefined) throw new Error('INVALID_LOCATION_INTERACTION');
  return Buffer.from([
    (opcode + cipher.nextInt) & 255,
    x >> 8,
    x & 255,
    z >> 8,
    z & 255,
    id >> 8,
    id & 255,
  ]);
}

const groundItemOpcodes = [247, 169, 108, 62, 117] as const;

/** A request for one numbered option of an item stack lying on a world tile. */
export type GroundItemOption = Readonly<{ x: number; z: number; item: number; option: number }>;

/** Encodes one ground-item option request after validating every field before using the cipher. */
export function encodeGroundItemOption(
  cipher: OpcodeCipher,
  request: GroundItemOption,
): Uint8Array {
  const { x, z, item, option } = request;
  if (
    ![x, z, item].every((value) => Number.isSafeInteger(value) && value >= 0 && value <= 0xffff) ||
    !Number.isInteger(option) ||
    option < 1 ||
    option > 5
  )
    throw new Error('INVALID_GROUND_ITEM_INTERACTION');
  const opcode = groundItemOpcodes[option - 1];
  if (opcode === undefined) throw new Error('INVALID_GROUND_ITEM_INTERACTION');
  return Buffer.from([
    (opcode + cipher.nextInt) & 255,
    x >> 8,
    x & 255,
    z >> 8,
    z & 255,
    item >> 8,
    item & 255,
  ]);
}
