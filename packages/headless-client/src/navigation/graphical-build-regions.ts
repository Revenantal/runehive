// Rebuild selection adapted from the pinned LostCity client (7d6ca61abda277cfed87d542e9e4aa3fe383b38d).
// See ../../LOSTCITY-LICENSE. This identifies requested assets, not visible or observed terrain.
import { Buffer } from 'node:buffer';

/** A map region selected by the graphical client's rebuild, before cache availability is known. */
export type GraphicalBuildRegion = Readonly<{ x: number; z: number; request: boolean }>;

/** Computes the pinned client's build-area map regions from an ordinary rebuild packet. */
export function graphicalBuildRegions(payload: Uint8Array): readonly GraphicalBuildRegion[] {
  if (!(payload instanceof Uint8Array) || payload.length !== 4)
    throw new Error('INVALID_REBUILD_PACKET');
  const data = Buffer.from(payload);
  const zoneX = data.readUInt16BE(0);
  const zoneZ = data.readUInt16BE(2);
  if (zoneX < 6 || zoneZ < 6 || zoneX > 2041 || zoneZ > 2041)
    throw new Error('UNSUPPORTED_BUILD_AREA');
  const tutorial =
    ((zoneX / 8 === 48 || zoneX / 8 === 49) && zoneZ / 8 === 48) ||
    (zoneX / 8 === 48 && zoneZ / 8 === 148);
  const regions: GraphicalBuildRegion[] = [];
  for (let x = Math.trunc((zoneX - 6) / 8); x <= Math.trunc((zoneX + 6) / 8); x++) {
    for (let z = Math.trunc((zoneZ - 6) / 8); z <= Math.trunc((zoneZ + 6) / 8); z++) {
      const skipped =
        tutorial && (z === 49 || z === 149 || z === 147 || x === 50 || (x === 49 && z === 47));
      regions.push({ x, z, request: !skipped });
    }
  }
  return regions;
}
