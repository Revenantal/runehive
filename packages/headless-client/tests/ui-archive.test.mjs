import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import { test } from 'node:test';
import { loadUiArchive } from '../src/interface/ui-archive.ts';

const num = (value, size) =>
  Array.from({ length: size }, (_, i) => (value >>> (8 * (size - 1 - i))) & 255);
const hash = (name) =>
  [...name.toUpperCase()].reduce(
    (value, char) => (Math.imul(value, 61) + char.charCodeAt(0) - 32) >>> 0,
    0,
  );
const archive = (name, content) => {
  const body = Uint8Array.from([
    0,
    1,
    ...num(hash(name), 4),
    ...num(content.length, 3),
    ...num(content.length, 3),
    ...content,
  ]);
  return Uint8Array.from([...num(body.length, 3), ...num(body.length, 3), ...body]);
};
const fixture = () => {
  const title = archive('index.dat', [1, 2]);
  const media = archive('index.dat', [3, 4]);
  const checksums = new Uint8Array(40);
  const view = new DataView(checksums.buffer);
  view.setUint32(4, crc32(title));
  view.setUint32(16, crc32(media));
  view.setInt32(32, 1);
  let sum = 1234;
  for (let i = 0; i < 9; i++) sum = ((sum << 1) + view.getInt32(i * 4)) | 0;
  view.setInt32(36, sum);
  const calls = [];
  const source = {
    async archive(name, crc) {
      calls.push([name, crc]);
      return name === 'title' ? title : media;
    },
    async mapFile() {
      throw new Error('MAP_FETCH_FORBIDDEN');
    },
    bzip(bytes) {
      return bytes.subarray(4);
    },
  };
  return { title, media, checksums, calls, source };
};

test('loads only the selected pinned slot and checks each archive CRC', async () => {
  const { title, media, source, checksums, calls } = fixture();
  const signal = new AbortController().signal;
  assert.deepEqual(
    (await loadUiArchive(source, checksums, 'title', signal)).get('index.dat'),
    Uint8Array.of(1, 2),
  );
  assert.deepEqual(
    (await loadUiArchive(source, checksums, 'media', signal)).get('index.dat'),
    Uint8Array.of(3, 4),
  );
  assert.deepEqual(calls, [
    ['title', crc32(title) | 0],
    ['media', crc32(media) | 0],
  ]);
  const loaded = await loadUiArchive(source, checksums, 'title', signal);
  assert.throws(() => loaded.get('missing.dat'), /CLIENT_ARCHIVE_MEMBER_MISSING/);
});

test('rejects incorrect checksum tables, archive bytes, oversize and unavailable source', async () => {
  const { source, checksums } = fixture();
  const signal = new AbortController().signal;
  await assert.rejects(
    loadUiArchive(source, checksums.subarray(0, 39), 'title', signal),
    /INVALID_UI_CHECKSUMS/,
  );
  const altered = checksums.slice();
  altered[4] ^= 1;
  await assert.rejects(loadUiArchive(source, altered, 'title', signal), /INVALID_UI_CHECKSUMS/);
  await assert.rejects(loadUiArchive(source, checksums, 'invalid', signal), /INVALID_UI_ARCHIVE/);
  await assert.rejects(
    loadUiArchive(
      { ...source, archive: async () => Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8) },
      checksums,
      'title',
      signal,
    ),
    /CLIENT_ARCHIVE_CRC_MISMATCH/,
  );
  await assert.rejects(
    loadUiArchive(
      { ...source, archive: async () => new Uint8Array(8 * 1024 * 1024 + 1) },
      checksums,
      'title',
      signal,
    ),
    /INVALID_CLIENT_ARCHIVE/,
  );
  await assert.rejects(
    loadUiArchive(
      {
        ...source,
        archive: async () => {
          throw new Error('ASSET_HTTP_FAILURE');
        },
      },
      checksums,
      'title',
      signal,
    ),
    /ASSET_HTTP_FAILURE/,
  );
});

test('checks cancellation before and after host acquisition', async () => {
  const { source, checksums, title } = fixture();
  await assert.rejects(
    loadUiArchive(source, checksums, 'title', AbortSignal.abort()),
    /ASSET_LOAD_ABORTED/,
  );
  const controller = new AbortController();
  await assert.rejects(
    loadUiArchive(
      {
        ...source,
        archive: async () => {
          controller.abort();
          return title;
        },
      },
      checksums,
      'title',
      controller.signal,
    ),
    /ASSET_LOAD_ABORTED/,
  );
});
