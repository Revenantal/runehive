import assert from 'node:assert/strict';
import { crc32, gzipSync } from 'node:zlib';
import { test } from 'node:test';
import { ClientArchive } from '../src/navigation/client-archive.ts';
import { loadStaticAssets } from '../src/navigation/client-assets.ts';

const bzip = (framed, maximum) => {
  assert.deepEqual([...framed.subarray(0, 4)], [66, 90, 104, 49]);
  assert.ok(framed.length - 4 <= maximum);
  return framed.subarray(4);
};
const num = (n, size) => Array.from({ length: size }, (_, i) => (n >>> ((size - i - 1) * 8)) & 255);
const hash = (name) =>
  [...name.toUpperCase()].reduce((n, c) => (Math.imul(n, 61) + c.charCodeAt(0) - 32) >>> 0, 0);
function archive(members) {
  const entries = Object.entries(members);
  const body = Uint8Array.from([
    ...num(entries.length, 2),
    ...entries.flatMap(([name, data]) => [
      ...num(hash(name), 4),
      ...num(data.length, 3),
      ...num(data.length, 3),
    ]),
    ...entries.flatMap(([, data]) => [...data]),
  ]);
  return Uint8Array.from([...num(body.length, 3), ...num(body.length, 3), ...body]);
}
function mapFile(raw, version) {
  return Uint8Array.from([...gzipSync(raw), ...num(version, 2)]);
}
function fixture() {
  const ground = mapFile(new Uint8Array(16384), 1);
  const locs = mapFile(Uint8Array.from([0]), 2);
  const index = [];
  for (let x = 49; x <= 51; x++)
    for (let z = 49; z <= 51; z++)
      index.push(...num((x << 8) | z, 2), ...num(0, 2), ...num(1, 2), 0);
  const versions = Uint8Array.from([...num(1, 2), ...num(2, 2)]);
  const mapCrcs = Uint8Array.from([
    ...num(crc32(ground.subarray(0, -2)), 4),
    ...num(crc32(locs.subarray(0, -2)), 4),
  ]);
  const config = archive({ 'loc.idx': [0, 0], 'loc.dat': [0, 0] });
  const versionlist = archive({ map_index: index, map_version: versions, map_crc: mapCrcs });
  const checksums = new Uint8Array(40);
  checksums.set(num(crc32(config), 4), 8);
  checksums.set(num(crc32(versionlist), 4), 20);
  const source = {
    async archive(name) {
      return name === 'config' ? config : versionlist;
    },
    async mapFile(id) {
      return id === 0 ? ground : locs;
    },
    bzip,
  };
  return { source, checksums, ground };
}

test('validates indexed archives and loads all nine regions with map version and CRC checks', async () => {
  const { source, checksums } = fixture();
  const loaded = await loadStaticAssets(source, checksums, 50, 50, new AbortController().signal);
  assert.equal(loaded.regions.length, 9);
  assert.equal(loaded.regions[0].flags.length, 16384);
  assert.equal(loaded.definitions.size, 0);
});

test('rejects corrupted archives, wrong versions, malformed tables and cancellation', async () => {
  const { source, checksums, ground } = fixture();
  const corrupted = Uint8Array.from(ground);
  corrupted[3] ^= 1;
  const corruptSource = {
    ...source,
    async mapFile() {
      return corrupted;
    },
  };
  await assert.rejects(
    loadStaticAssets(corruptSource, checksums, 50, 50, new AbortController().signal),
    /MAP_FILE_INTEGRITY_MISMATCH/,
  );
  const brokenChecksums = Uint8Array.from(checksums);
  brokenChecksums[8] ^= 1;
  await assert.rejects(
    loadStaticAssets(source, brokenChecksums, 50, 50, new AbortController().signal),
    /CLIENT_ARCHIVE_CRC_MISMATCH/,
  );
  await assert.rejects(
    loadStaticAssets(source, checksums, 50, 50, AbortSignal.abort()),
    /ASSET_LOAD_ABORTED/,
  );
  const bad = archive({ foo: [1] });
  assert.throws(
    () => new ClientArchive(bad, crc32(bad) ^ 1, bzip),
    /CLIENT_ARCHIVE_CRC_MISMATCH|INVALID_CLIENT_ARCHIVE/,
  );
  assert.throws(
    () => new ClientArchive(bad, crc32(bad), () => new Uint8Array()).get('foo'),
    /CLIENT_ARCHIVE_SIZE_MISMATCH/,
  );
});
