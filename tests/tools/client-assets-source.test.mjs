import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClientAssetSource } from '../../tools/headless-experiment/client-assets-source.mjs';

test('archive transport streams selected signed-checksum paths without a real network', async () => {
  const original = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(url);
    return new Response(Uint8Array.of(1, 2, 3));
  };
  try {
    const source = createClientAssetSource('synthetic.invalid');
    assert.deepEqual(
      await source.archive('title', -7, new AbortController().signal),
      Uint8Array.of(1, 2, 3),
    );
    assert.deepEqual(
      await source.archive('media', 8, new AbortController().signal),
      Uint8Array.of(1, 2, 3),
    );
    assert.deepEqual(urls, [
      'http://synthetic.invalid:8888/title-7',
      'http://synthetic.invalid:8888/media8',
    ]);
  } finally {
    globalThis.fetch = original;
  }
});

test('archive transport rejects HTTP failure and oversized advertised or streamed bodies', async () => {
  const original = globalThis.fetch;
  const source = createClientAssetSource('synthetic.invalid');
  const signal = new AbortController().signal;
  try {
    globalThis.fetch = async () => new Response(null, { status: 404 });
    await assert.rejects(source.archive('title', 1, signal), /ASSET_HTTP_FAILURE/);
    globalThis.fetch = async () => new Response(null);
    await assert.rejects(source.archive('title', 1, signal), /ASSET_HTTP_FAILURE/);
    globalThis.fetch = async () => new Response(new Uint8Array(8 * 1024 * 1024));
    assert.equal((await source.archive('title', 1, signal)).length, 8 * 1024 * 1024);
    globalThis.fetch = async () =>
      new Response(Uint8Array.of(1), {
        headers: { 'content-length': String(8 * 1024 * 1024 + 1) },
      });
    await assert.rejects(source.archive('media', 1, signal), /ASSET_ARCHIVE_TOO_LARGE/);
    globalThis.fetch = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(8 * 1024 * 1024));
            controller.enqueue(Uint8Array.of(1));
            controller.close();
          },
        }),
      );
    await assert.rejects(source.archive('media', 1, signal), /ASSET_ARCHIVE_TOO_LARGE/);
  } finally {
    globalThis.fetch = original;
  }
});
