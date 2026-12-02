import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Bundles from Engine-TS 5522cd0cd82f0df07d99c142574d4706815f1c9c.
const clientHash = 'aba25aa99964b46c6be746d8e9814e20cc6b1c8d8270e6f2b398d1db9f89d3d4';
const workerHash = 'e37e53106c6b819903a38ac888f5100c8723154647b1fe59f4f14120f9c4b906';
/**
 * Static files the stock client fetches for its music player, pinned to the same engine revision.
 * Without them the client's MIDI start-up fails, though rendering still works.
 */
export const musicAssets = Object.freeze({
  '/client/tinymidipcm.wasm': {
    hash: 'e11ec432ba10122de067f67d5803787104c413618e6c4ceb937ea61a0d8a0a18',
    type: 'application/wasm',
  },
  '/client/SCC1_Florestan.sf2': {
    hash: '6cc153f925bc3c0136d431802bd0039587dd3b3ef4a05b2e9d316c48f41a0363',
    type: 'application/octet-stream',
  },
});
const bootstrap = readFileSync(new URL('./renderer-bootstrap.mjs', import.meta.url));
const viewerBootstrap = readFileSync(new URL('./viewer-bootstrap.mjs', import.meta.url));
const viewerSynchronization = readFileSync(
  new URL('./viewer-synchronization.mjs', import.meta.url),
);
const clientLicense = readFileSync(new URL('./LOSTCITY-LICENSE', import.meta.url), 'utf8');
const socketModule = readFileSync(new URL('./mirror-socket.mjs', import.meta.url));
const page = Buffer.from(
  '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#000}canvas{display:block}#state{position:absolute;color:white}</style></head><body><div id="state">Loading renderer…</div><canvas id="canvas" width="765" height="503"></canvas><script type="module" src="/renderer-bootstrap.mjs"></script></body></html>',
);

const viewerPage = Buffer.from(
  '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#000}canvas{display:block;visibility:hidden}#state{position:absolute;inset:0;display:grid;place-items:center;background:#090909;color:#ddd;font:14px monospace}#sync-content{display:grid;justify-items:center;gap:14px}#sync-progress{width:240px;height:8px;accent-color:#aaa}</style></head><body><div id="state" role="status"><div id="sync-content"><span id="sync-message">Synchronizing game state</span><progress id="sync-progress" max="100" aria-label="Estimated synchronization progress"></progress></div></div><canvas id="canvas" width="765" height="503"></canvas><script type="module" src="/renderer-bootstrap.mjs"></script></body></html>',
);

/** Patches only the verified pinned client bundle, refusing any unfamiliar revision. */
export function patchRendererClient(input) {
  const data = Buffer.from(input);
  if (createHash('sha256').update(data).digest('hex') !== clientHash)
    throw new Error('RENDERER_CLIENT_REVISION_MISMATCH');
  let script = data.toString('utf8');
  const seeds =
    'new Int32Array([Math.floor(99999999*Math.random()),Math.floor(99999999*Math.random()),';
  const ready = 'await this.Tj();let N=0,s=0,A=256,t=1,d=0;';
  if (script.split(seeds).length !== 2 || script.split(ready).length !== 2)
    throw new Error('RENDERER_CLIENT_PATCH_MISMATCH');
  script = script.replace(seeds, 'new Int32Array([0,0,');
  script = script.replace(
    ready,
    'await this.Tj();globalThis.__runehiveReady(this);let N=0,s=0,A=256,t=1,d=0;',
  );
  return Buffer.from(`/*\n${clientLicense}\n*/\n${script}`);
}

/** Creates the loopback-only renderer HTTP handler; callers own the listening socket. */
export function createRendererHandler({
  mirror,
  gameHost,
  fetchAsset,
  onAssetError = () => {},
  maxPacketViewers = 1,
  acquireViewer = () => () => {},
  viewerMode = false,
  pinnedAssets = musicAssets,
}) {
  if (!Number.isInteger(maxPacketViewers) || maxPacketViewers < 1 || maxPacketViewers > 16)
    throw new Error('INVALID_RENDERER_VIEWER_LIMIT');
  const host = gameHost.includes(':') ? `[${gameHost}]:8888` : `${gameHost}:8888`;
  const config = Buffer.from(JSON.stringify({ host, secured: false }));
  let packetViewers = 0;
  /** Pipes an ordered replay to the isolated renderer with bounded backpressure. */
  function packets(response, at = null) {
    const snapshot = at === null ? null : mirror.snapshot?.(at);
    if (at !== null && !snapshot) {
      response.writeHead(409);
      response.end('Replay moment unavailable');
      return;
    }
    if (packetViewers >= maxPacketViewers) {
      response.writeHead(503);
      response.end();
      return;
    }
    let releaseViewer;
    try {
      releaseViewer = acquireViewer();
    } catch {
      releaseViewer = null;
    }
    if (typeof releaseViewer !== 'function') {
      response.writeHead(503);
      response.end();
      return;
    }
    packetViewers++;
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    let blocked = false;
    let pending = [];
    let pendingOffset = 0;
    let pendingBytes = 0;
    let ended = false;
    let unsubscribe = () => {};
    /** Closes an incomplete stream instead of silently skipping frames. */
    function end() {
      if (ended) return;
      ended = true;
      packetViewers--;
      try {
        releaseViewer();
      } catch {
        // Cleanup must continue even when shared accounting fails.
      }
      pending = [];
      pendingOffset = 0;
      pendingBytes = 0;
      unsubscribe();
      response.destroy();
    }
    /** Writes one frame or retains it until the socket drains. */
    function send(data) {
      if (ended) return;
      if (blocked) {
        pendingBytes += Buffer.byteLength(data);
        if (pendingBytes > 12 * 1024 * 1024 || pending.length - pendingOffset >= 65536) {
          end();
          return;
        }
        pending.push(data);
        return;
      }
      blocked = !response.write(data);
    }
    response.on('drain', () => {
      blocked = false;
      while (!ended && !blocked && pendingOffset < pending.length) {
        const data = pending[pendingOffset++];
        pendingBytes -= Buffer.byteLength(data);
        send(data);
      }
      if (pendingOffset === pending.length) {
        pending = [];
        pendingOffset = 0;
      } else if (pendingOffset > 1024 && pendingOffset * 2 > pending.length) {
        pending = pending.slice(pendingOffset);
        pendingOffset = 0;
      }
    });
    response.once('close', end);
    response.once('error', end);
    const sendFrame = (bytes) =>
      send(
        `data: ${JSON.stringify({ type: 'frame', data: Buffer.from(bytes).toString('base64') })}\n\n`,
      );
    if (snapshot) {
      for (const frame of snapshot) sendFrame(frame);
    } else {
      unsubscribe = mirror.subscribe((event) => {
        if (event.type === 'unavailable') {
          end();
          return;
        }
        sendFrame(event.bytes);
      });
    }
    // The marker follows the whole replay, telling a viewer it is now receiving live packets.
    if (viewerMode) send('data: {"type":"live"}\n\n');
    if (ended) unsubscribe();
  }
  /** Returns true for the only ordinary cache paths this client can request. */
  function cachePath(path) {
    return (
      path === '/crc' ||
      /^\/(title|config|interface|media|textures|wordenc|sounds|versionlist)-?\d+$/.test(path)
    );
  }
  /** Handles only the private renderer page, verified client and ordinary assets. */
  return async function handle(request, response) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.method !== 'GET') {
      response.writeHead(405);
      response.end();
      return;
    }
    const url = new URL(request.url, 'http://localhost');
    const path = url.pathname;
    if (viewerMode && path === '/replay-info') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ replay: mirror.range?.() ?? null }));
      return;
    }
    if (path === '/packets') {
      const at = url.searchParams.get('at');
      if (
        at !== null &&
        (!viewerMode || !/^\d{1,16}$/.test(at) || !Number.isSafeInteger(Number(at)))
      ) {
        response.writeHead(400);
        response.end('Invalid replay moment');
        return;
      }
      packets(response, at === null ? null : Number(at));
      return;
    }
    if (path === '/' || (viewerMode && path === '/viewer')) {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(viewerMode ? viewerPage : page);
      return;
    }
    if (path === '/renderer-config') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(config);
      return;
    }
    if (
      path === '/renderer-bootstrap.mjs' ||
      path === '/mirror-socket.mjs' ||
      (viewerMode && path === '/viewer-synchronization.mjs')
    ) {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      response.end(
        path === '/renderer-bootstrap.mjs'
          ? viewerMode
            ? viewerBootstrap
            : bootstrap
          : path === '/viewer-synchronization.mjs'
            ? viewerSynchronization
            : socketModule,
      );
      return;
    }
    const pinned = Object.hasOwn(pinnedAssets, path) ? pinnedAssets[path] : null;
    if (pinned) {
      try {
        const asset = await fetchAsset(path);
        if (createHash('sha256').update(asset).digest('hex') !== pinned.hash)
          throw new Error('RENDERER_ASSET_REVISION_MISMATCH');
        response.writeHead(200, { 'Content-Type': pinned.type });
        response.end(asset);
      } catch (error) {
        onAssetError(
          error?.message === 'RENDERER_ASSET_REVISION_MISMATCH' ||
            error?.message === 'RENDERER_ASSET_TOO_LARGE'
            ? error.message
            : 'RENDERER_ASSET_UNAVAILABLE',
        );
        response.writeHead(502);
        response.end('Renderer asset unavailable');
      }
      return;
    }
    if (path === '/client/client.js' || path === '/client/ondemandworker.js' || cachePath(path)) {
      try {
        const asset = await fetchAsset(path);
        if (
          path === '/client/ondemandworker.js' &&
          createHash('sha256').update(asset).digest('hex') !== workerHash
        )
          throw new Error('RENDERER_WORKER_REVISION_MISMATCH');
        const bytes =
          path === '/client/client.js'
            ? patchRendererClient(asset)
            : path === '/client/ondemandworker.js'
              ? Buffer.concat([Buffer.from(`/*\n${clientLicense}\n*/\n`), asset])
              : asset;
        response.writeHead(200, {
          'Content-Type': path.endsWith('.js')
            ? 'text/javascript; charset=utf-8'
            : 'application/octet-stream',
        });
        response.end(bytes);
      } catch (error) {
        const known = new Set([
          'RENDERER_CLIENT_REVISION_MISMATCH',
          'RENDERER_CLIENT_PATCH_MISMATCH',
          'RENDERER_WORKER_REVISION_MISMATCH',
          'RENDERER_ASSET_TOO_LARGE',
        ]);
        onAssetError(known.has(error?.message) ? error.message : 'RENDERER_ASSET_UNAVAILABLE');
        response.writeHead(502);
        response.end('Renderer asset unavailable');
      }
      return;
    }
    response.writeHead(404);
    response.end();
  };
}
