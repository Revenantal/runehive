#!/usr/bin/env node
import { createServer } from 'node:http';
import { createRendererHandler } from './renderer-http.mjs';
import { startChromiumRenderer } from './chromium-renderer.mjs';

// Synthetic client: it receives a replay frame via the fake socket and paints a canvas.
// This fixture deliberately does not load LostCity or connect to any game server.
const fixture = `export class Client {
  ingame = false;
  constructor() { globalThis.__runehiveReady(this); }
  async login() {
    const socket = new WebSocket('ws://unused', 'binary');
    await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
    await new Promise(resolve => {
      let stage = 0;
      socket.onmessage = () => {
        stage++;
        if (stage === 1) socket.send(new Uint8Array([16, 1]));
        else if (stage === 2) { this.ingame = true; resolve(); }
        else { const ctx = document.querySelector('canvas').getContext('2d'); ctx.fillStyle = 'green'; ctx.fillRect(0, 0, 765, 503); }
      };
      socket.send(new Uint8Array([14, 0]));
    });
  }
}`;
const mirror = {
  subscribe(fn) {
    fn({ type: 'frame', bytes: Uint8Array.of(11, 12) });
    return () => {};
  },
};
const handler = createRendererHandler({
  mirror,
  gameHost: '127.0.0.1',
  fetchAsset: async () => {
    throw new Error('UNEXPECTED_ASSET');
  },
});
const server = createServer((request, response) => {
  if (request.url === '/client/client.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript' });
    response.end(fixture);
  } else void handler(request, response);
});
let renderer;
let timeout;
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('SELF_CHECK_LISTENER_UNAVAILABLE');
  let gotFrame;
  let failed;
  const captured = new Promise((resolve, reject) => {
    gotFrame = resolve;
    failed = reject;
  });
  renderer = await startChromiumRenderer({
    url: `http://127.0.0.1:${address.port}`,
    onFrame: gotFrame,
    onUnavailable: () => failed(new Error('SELF_CHECK_RENDERER_UNAVAILABLE')),
    readPortFile: async () => {
      throw new Error('SELF_CHECK_PORT_FILE_HIDDEN');
    },
  });
  const png = await Promise.race([
    captured,
    new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('SELF_CHECK_TIMEOUT')), 15000);
    }),
  ]);
  if (
    png.toString('ascii', 1, 4) !== 'PNG' ||
    png.readUInt32BE(16) !== 765 ||
    png.readUInt32BE(20) !== 503
  )
    throw new Error('SELF_CHECK_FRAME_INVALID');
  console.log(
    'Synthetic Chromium replay produced a 765×503 PNG using stderr-only DevTools discovery; no game was contacted.',
  );
} finally {
  clearTimeout(timeout);
  await renderer?.stop();
  server.closeAllConnections();
  if (server.listening) await new Promise((resolve) => server.close(resolve));
}
