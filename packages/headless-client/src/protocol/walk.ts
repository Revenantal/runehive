import { Buffer } from 'node:buffer';
import type { Tile } from '../state/position.ts';
import type { LocalTile } from '../navigation/route.ts';
import type { OpcodeCipher } from './packet-stream.ts';

/**
 * Compresses a validated unit-step route to direction-change waypoints. Each stretch between
 * waypoints is a single straight or diagonal run, so the server's own stepping cannot differ.
 */
export function compressRoute(start: LocalTile, route: readonly LocalTile[]): readonly LocalTile[] {
  if (
    ![start, ...route].every(
      (point) => Number.isSafeInteger(point.x) && Number.isSafeInteger(point.z),
    )
  )
    throw new Error('INVALID_ROUTE_POINT');
  const corners: LocalTile[] = [];
  let previous = start;
  for (let index = 0; index < route.length; index++) {
    const point = route[index];
    if (!point) throw new Error('INVALID_ROUTE_POINT');
    const dx = point.x - previous.x;
    const dz = point.z - previous.z;
    if (Math.max(Math.abs(dx), Math.abs(dz)) !== 1) throw new Error('ROUTE_STEP_NOT_UNIT');
    const next = route[index + 1];
    if (!next || next.x - point.x !== dx || next.z - point.z !== dz) corners.push({ ...point });
    previous = point;
  }
  return corners;
}

/** Encodes one bounded plain walk after validating every waypoint before consuming a cipher byte. */
export function encodeWalk(
  cipher: OpcodeCipher,
  start: Tile,
  waypoints: readonly Tile[],
  operationClick = false,
): Uint8Array {
  if (
    ![start.x, start.z].every(
      (value) => Number.isSafeInteger(value) && value >= 0 && value <= 65535,
    ) ||
    !Number.isInteger(start.level) ||
    start.level < 0 ||
    start.level > 3
  )
    throw new Error('INVALID_WALK_START');
  if (waypoints.length < 1 || waypoints.length > 24) throw new Error('INVALID_WALK_WAYPOINTS');
  const offsets: number[] = [];
  for (const point of waypoints) {
    const dx = point.x - start.x;
    const dz = point.z - start.z;
    if (
      !Number.isSafeInteger(point.x) ||
      !Number.isSafeInteger(point.z) ||
      point.level !== start.level ||
      dx < -128 ||
      dx > 127 ||
      dz < -128 ||
      dz > 127 ||
      point.x < 0 ||
      point.x > 65535 ||
      point.z < 0 ||
      point.z > 65535
    )
      throw new Error('INVALID_WALK_WAYPOINTS');
    offsets.push(dx & 255, dz & 255);
  }
  const payload = [0, start.x >> 8, start.x & 255, start.z >> 8, start.z & 255, ...offsets];
  // The operation-click variant keeps a pending interaction; a plain walk cancels it.
  return Buffer.from([
    ((operationClick ? 138 : 207) + cipher.nextInt) & 255,
    payload.length,
    ...payload,
  ]);
}
