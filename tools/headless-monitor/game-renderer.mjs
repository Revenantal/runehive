import { createServer } from 'node:http';
import net from 'node:net';
import { createRendererHandler } from './renderer-http.mjs';
import { startChromiumRenderer } from './chromium-renderer.mjs';

/** Starts a host-only renderer for one mirror, returning a cleanup handle. */
export async function startGameRenderer({ mirror, gameHost, onFrame, onUnavailable }) {
  const cacheHost = net.isIP(gameHost) === 6 ? `[${gameHost}]` : gameHost;
  /** Reads a bounded asset from the existing ordinary client cache endpoint. */
  async function fetchAsset(path) {
    const response = await fetch(`http://${cacheHost}:8888${path}`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok || !response.body) throw new Error('RENDERER_ASSET_UNAVAILABLE');
    const chunks = [];
    let total = 0;
    for await (const chunk of response.body) {
      total += chunk.length;
      if (total > 32 * 1024 * 1024) throw new Error('RENDERER_ASSET_TOO_LARGE');
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  const handler = createRendererHandler({
    mirror,
    gameHost,
    fetchAsset,
    onAssetError: onUnavailable,
  });
  const connections = new Set();
  const server = createServer((request, response) => {
    void handler(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.destroy();
    });
  });
  server.on('connection', (socket) => {
    connections.add(socket);
    socket.once('close', () => connections.delete(socket));
  });
  let renderer;
  let stopped = false;
  /** Stops browser, private packet stream and loopback listener. */
  async function stop() {
    if (stopped) return;
    stopped = true;
    await renderer?.stop();
    for (const connection of connections) connection.destroy();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  }
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('RENDERER_LISTENER_UNAVAILABLE');
    renderer = await startChromiumRenderer({
      url: `http://127.0.0.1:${address.port}/`,
      onFrame,
      onUnavailable,
    });
    return Object.freeze({ stop });
  } catch (error) {
    await stop();
    throw error;
  }
}
