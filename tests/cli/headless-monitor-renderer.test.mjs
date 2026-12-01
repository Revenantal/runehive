import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  createRendererHandler,
  patchRendererClient,
} from '../../tools/headless-monitor/renderer-http.mjs';

class Response extends EventEmitter {
  headers = {};
  chunks = [];
  status = 200;
  destroyed = false;
  writable = true;
  setHeader(name, value) {
    this.headers[name] = value;
  }
  writeHead(status, headers = {}) {
    this.status = status;
    Object.assign(this.headers, headers);
  }
  write(value) {
    this.chunks.push(value);
    return this.writable;
  }
  end(value) {
    if (value !== undefined) this.chunks.push(value);
    this.ended = true;
  }
  destroy() {
    if (!this.destroyed) {
      this.destroyed = true;
      this.emit('close');
    }
  }
}
function setup() {
  let receiver;
  let removed = false;
  const paths = [];
  const reasons = [];
  const mirror = {
    subscribe(fn) {
      receiver = fn;
      return () => {
        removed = true;
      };
    },
  };
  const handle = createRendererHandler({
    mirror,
    gameHost: '127.0.0.1',
    fetchAsset: async (path) => {
      paths.push(path);
      return Buffer.from('fixture');
    },
    onAssetError: (reason) => reasons.push(reason),
  });
  return { handle, paths, reasons, send: (event) => receiver(event), removed: () => removed };
}
async function request(handle, url, method = 'GET', response = new Response()) {
  await handle({ method, url }, response);
  return response;
}

test('private renderer proxies only approved assets and rejects unverified client bundles', async () => {
  const { handle, paths, reasons } = setup();
  const home = await request(handle, '/');
  assert.match(home.chunks[0].toString(), /<canvas/);
  assert.equal((await request(handle, '/renderer-config')).status, 200);
  assert.equal((await request(handle, '/crc')).status, 200);
  assert.equal((await request(handle, '/config123')).status, 200);
  assert.equal((await request(handle, '/client/client.js')).status, 502);
  assert.equal((await request(handle, '/worldmap.jag')).status, 404);
  assert.equal((await request(handle, '/packets', 'POST')).status, 405);
  assert.deepEqual(paths, ['/crc', '/config123', '/client/client.js']);
  assert.deepEqual(reasons, ['RENDERER_CLIENT_REVISION_MISMATCH']);
  assert.throws(
    () => patchRendererClient(Buffer.from('wrong revision')),
    /RENDERER_CLIENT_REVISION_MISMATCH/,
  );
});

test('private packet endpoint preserves queued frame order and closes on lost replay', async () => {
  const context = setup();
  const response = new Response();
  response.writable = false;
  await request(context.handle, '/packets', 'GET', response);
  context.send({ type: 'frame', bytes: Uint8Array.of(1) });
  context.send({ type: 'frame', bytes: Uint8Array.of(2) });
  context.send({ type: 'frame', bytes: Uint8Array.of(3) });
  assert.equal(response.chunks.length, 1);
  response.writable = true;
  response.emit('drain');
  assert.deepEqual(
    response.chunks.map((chunk) => JSON.parse(chunk.slice(6)).data),
    ['AQ==', 'Ag==', 'Aw=='],
  );
  context.send({ type: 'unavailable' });
  assert.equal(response.destroyed, true);
  assert.equal(context.removed(), true);
});

test('viewer replay streams are independent and capped', async () => {
  const subscribers = new Set();
  const mirror = {
    subscribe(fn) {
      subscribers.add(fn);
      fn({ type: 'frame', bytes: Uint8Array.of(7) });
      return () => subscribers.delete(fn);
    },
  };
  const handle = createRendererHandler({
    mirror,
    gameHost: '127.0.0.1',
    fetchAsset: async () => Buffer.alloc(0),
    maxPacketViewers: 2,
  });
  const first = await request(handle, '/packets');
  const second = await request(handle, '/packets');
  assert.equal((await request(handle, '/packets')).status, 503);
  assert.equal(first.chunks.length, 1);
  assert.equal(second.chunks.length, 1);
  first.destroy();
  assert.equal(subscribers.size, 1);
  for (const send of subscribers) send({ type: 'frame', bytes: Uint8Array.of(8) });
  assert.equal(first.chunks.length, 1);
  assert.equal(second.chunks.length, 2);
  const replacement = await request(handle, '/packets');
  assert.equal(replacement.status, 200);
  second.destroy();
  replacement.destroy();
  assert.equal(subscribers.size, 0);
});

test('viewer mode serves a same-origin asset-proxy bootstrap without changing host mode', async () => {
  const mirror = { subscribe: () => () => {} };
  const handle = createRendererHandler({
    mirror,
    gameHost: '127.0.0.1',
    fetchAsset: async () => Buffer.alloc(0),
    maxPacketViewers: 2,
    viewerMode: true,
  });
  const page = await request(handle, '/viewer');
  assert.match(page.chunks[0].toString(), /<canvas/);
  assert.match(page.chunks[0].toString(), /Synchronizing game state<\/span><progress/);
  assert.match(page.chunks[0].toString(), /aria-label="Estimated synchronization progress"/);
  const module = await request(handle, '/renderer-bootstrap.mjs');
  assert.match(module.chunks[0].toString(), /location\.host.*on-demand/);
  assert.doesNotMatch(module.chunks[0].toString(), /fetch\('\/renderer-config'\)/);
});

test('viewer mode marks the end of the replay; host mode never sends the marker', async () => {
  const mirror = {
    subscribe(fn) {
      fn({ type: 'frame', bytes: Uint8Array.of(1) });
      fn({ type: 'frame', bytes: Uint8Array.of(2) });
      return () => {};
    },
  };
  const options = { mirror, gameHost: '127.0.0.1', fetchAsset: async () => Buffer.alloc(0) };
  const viewer = await request(createRendererHandler({ ...options, viewerMode: true }), '/packets');
  const messages = viewer.chunks.map((chunk) => JSON.parse(chunk.toString().slice(6)).type);
  assert.deepEqual(messages, ['frame', 'frame', 'live']);
  const host = await request(createRendererHandler(options), '/packets');
  assert.equal(
    host.chunks.some((chunk) => chunk.toString().includes('live')),
    false,
  );
});

test('music assets are served only when they match their pinned hash', async () => {
  const { createHash } = await import('node:crypto');
  const body = Buffer.from('synthetic music asset');
  const pinnedAssets = {
    '/client/tinymidipcm.wasm': {
      hash: createHash('sha256').update(body).digest('hex'),
      type: 'application/wasm',
    },
  };
  const reasons = [];
  const mirror = { subscribe: () => () => {} };
  const make = (asset) =>
    createRendererHandler({
      mirror,
      gameHost: '127.0.0.1',
      fetchAsset: async () => asset,
      onAssetError: (reason) => reasons.push(reason),
      pinnedAssets,
    });
  const good = await request(make(body), '/client/tinymidipcm.wasm');
  assert.equal(good.status, 200);
  assert.equal(good.headers['Content-Type'], 'application/wasm');
  const bad = await request(make(Buffer.from('tampered')), '/client/tinymidipcm.wasm');
  assert.equal(bad.status, 502);
  assert.deepEqual(reasons, ['RENDERER_ASSET_REVISION_MISMATCH']);
  assert.equal((await request(make(body), '/client/other.wasm')).status, 404);
});

test('historical replay emits only the selected prefix and never subscribes to live frames', async () => {
  let subscribed = false;
  const mirror = {
    range: () => ({
      start: 100,
      end: 200,
      packets: 2,
      bytes: 2,
      maxPackets: 65536,
      maxBytes: 1024,
    }),
    snapshot: (at) => (at === 150 ? [Uint8Array.of(1)] : null),
    subscribe: () => {
      subscribed = true;
      return () => {};
    },
  };
  const handler = createRendererHandler({
    mirror,
    gameHost: '127.0.0.1',
    fetchAsset: async () => Buffer.alloc(0),
    viewerMode: true,
  });
  const info = await request(handler, '/replay-info');
  assert.equal(JSON.parse(info.chunks[0].toString()).replay.start, 100);
  const historical = await request(handler, '/packets?at=150');
  assert.equal(historical.status, 200);
  assert.deepEqual(
    historical.chunks.map((chunk) => JSON.parse(chunk.toString().slice(6)).type),
    ['frame', 'live'],
  );
  assert.equal(subscribed, false);
  assert.equal((await request(handler, '/packets?at=bad')).status, 400);
  assert.equal((await request(handler, '/packets?at=99')).status, 409);
  historical.destroy();
});
