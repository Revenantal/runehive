import { crc32, gunzipSync } from 'node:zlib';
import { ClientArchive } from './client-archive.ts';
import type { BzipDecoder } from './client-archive.ts';
import { decodeLocationCollision } from './location-definition.ts';
import { decodeLocationArchive } from './location-archive.ts';
import { decodeTerrain } from './terrain.ts';
import type { NeighborRegion } from './covered-collision-grid.ts';
import type { LocationCollision } from './collision-grid.ts';

const limit = 8 * 1024 * 1024;
/** Transport and decompression capabilities controlled by the host, not a script. */
export type ClientAssetSource = Readonly<{
  archive: (
    name: 'config' | 'versionlist',
    signedCrc: number,
    signal: AbortSignal,
  ) => Promise<Uint8Array>;
  mapFile: (id: number, signal: AbortSignal) => Promise<Uint8Array>;
  bzip: BzipDecoder;
}>;
/** Validated static assets; they do not establish current dynamic scene coverage. */
export type StaticAssets = Readonly<{
  regions: readonly NeighborRegion[];
  definitions: ReadonlyMap<number, LocationCollision>;
}>;

/** Reads an exact big-endian integer from a bounded client table. */
function number(data: Uint8Array, offset: number, size: number): number {
  if (offset < 0 || offset + size > data.length) throw new Error('TRUNCATED_ASSET_TABLE');
  let value = 0;
  for (let i = 0; i < size; i++) value = value * 256 + (data[offset + i] ?? 0);
  return value;
}

/** Rejects cancellation before each acquisition or expensive decode. */
function active(signal: AbortSignal): void {
  if (signal.aborted) throw new Error('ASSET_LOAD_ABORTED');
}

/** Verifies advertised CRC and version before bounded gzip decompression. */
function mapPayload(
  data: Uint8Array,
  file: number,
  versions: Uint8Array,
  checksums: Uint8Array,
): Uint8Array {
  if (
    !(data instanceof Uint8Array) ||
    data.length < 3 ||
    data.length > limit ||
    file < 0 ||
    file >= 65535
  )
    throw new Error('INVALID_MAP_FILE');
  const version = number(versions, file * 2, 2);
  const expectedCrc = number(checksums, file * 4, 4);
  const payload = data.subarray(0, data.length - 2);
  if (number(data, data.length - 2, 2) !== version || crc32(payload) !== expectedCrc)
    throw new Error('MAP_FILE_INTEGRITY_MISMATCH');
  try {
    return Uint8Array.from(gunzipSync(payload, { maxOutputLength: limit }));
  } catch {
    throw new Error('INVALID_MAP_COMPRESSION');
  }
}

/** Loads one center region and all eight neighbors with client-advertised integrity checks. */
export async function loadStaticAssets(
  source: ClientAssetSource,
  checksums: Uint8Array,
  regionX: number,
  regionZ: number,
  signal: AbortSignal,
): Promise<StaticAssets> {
  if (
    !(checksums instanceof Uint8Array) ||
    checksums.length !== 40 ||
    !Number.isInteger(regionX) ||
    !Number.isInteger(regionZ) ||
    regionX < 1 ||
    regionX > 254 ||
    regionZ < 1 ||
    regionZ > 254
  )
    throw new Error('INVALID_ASSET_REQUEST');
  active(signal);
  const configCrc = number(checksums, 8, 4);
  const versionCrc = number(checksums, 20, 4);
  const configBytes = await source.archive('config', configCrc | 0, signal);
  active(signal);
  const config = new ClientArchive(configBytes, configCrc, source.bzip);
  const versionBytes = await source.archive('versionlist', versionCrc | 0, signal);
  active(signal);
  const versionList = new ClientArchive(versionBytes, versionCrc, source.bzip);
  const index = versionList.get('map_index');
  const versions = versionList.get('map_version');
  const mapCrcs = versionList.get('map_crc');
  const locationIndex = config.get('loc.idx');
  const locationData = config.get('loc.dat');
  if (index.length % 7 !== 0 || versions.length % 2 !== 0 || mapCrcs.length % 4 !== 0)
    throw new Error('INVALID_ASSET_TABLE');
  const rows = new Map<number, Readonly<{ terrain: number; locations: number }>>();
  for (let i = 0; i < index.length; i += 7) {
    const key = number(index, i, 2);
    if (rows.has(key)) throw new Error('DUPLICATE_MAP_REGION');
    rows.set(key, { terrain: number(index, i + 2, 2), locations: number(index, i + 4, 2) });
  }
  const regions: NeighborRegion[] = [];
  const definitions = new Map<number, LocationCollision>();
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      active(signal);
      const row = rows.get(((regionX + dx) << 8) | (regionZ + dz));
      if (!row) throw new Error('MAP_REGION_UNAVAILABLE');
      const terrainBytes = await source.mapFile(row.terrain, signal);
      active(signal);
      const flags = decodeTerrain(mapPayload(terrainBytes, row.terrain, versions, mapCrcs));
      const locationBytes = await source.mapFile(row.locations, signal);
      active(signal);
      const placements = decodeLocationArchive(
        mapPayload(locationBytes, row.locations, versions, mapCrcs),
      );
      for (const placement of placements)
        if (!definitions.has(placement.id))
          definitions.set(
            placement.id,
            decodeLocationCollision(locationIndex, locationData, placement.id),
          );
      regions.push({ dx, dz, flags, placements });
    }
  }
  return { regions, definitions };
}
