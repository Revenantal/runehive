import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import WebSocket, { WebSocketServer } from 'ws';
import { attachAssetWebSocket } from '../../tools/headless-monitor/asset-websocket.mjs';

/** Opens a local websocket listener for synthetic, server-free traffic. */
async function setup() {
  const upstream = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(upstream, 'listening');
  const server = createServer((_request, response) => response.writeHead(404).end());
  const proxy = attachAssetWebSocket(server, {
    gameHost: '127.0.0.1',
    gamePort: upstream.address().port,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `ws://127.0.0.1:${server.address().port}/on-demand`;
  return { upstream, server, proxy, url };
}
/** Disposes all synthetic listeners. */
async function cleanup(fixture) {
  fixture.proxy.close();
  for (const client of fixture.upstream.clients) client.terminate();
  await new Promise((resolve) => fixture.upstream.close(resolve));
  await new Promise((resolve) => fixture.server.close(resolve));
}

test('asset relay enforces the on-demand handshake and preserves binary requests', async () => {
  const fixture = await setup();
  try {
    const incoming = once(fixture.upstream, 'connection');
    const viewer = new WebSocket(fixture.url, 'binary');
    await once(viewer, 'open');
    const [server] = await incoming;
    const received = [];
    server.on('message', (data) => received.push(...data));
    viewer.send(Buffer.from([15, 1, 0]));
    viewer.send(Buffer.from([7, 2]));
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(received, [15, 1, 0, 7, 2]);
    const reply = once(viewer, 'message');
    server.send(Buffer.from([1, 2, 3]));
    const [bytes] = await reply;
    assert.deepEqual([...bytes], [1, 2, 3]);
    viewer.terminate();
  } finally {
    await cleanup(fixture);
  }
});

test('asset relay closes a login-shaped handshake and invalid asset requests', async () => {
  const fixture = await setup();
  try {
    for (const bytes of [Buffer.from([14, 0]), Buffer.from([15, 4, 0, 0, 0])]) {
      const viewer = new WebSocket(fixture.url, 'binary');
      await once(viewer, 'open');
      const closed = once(viewer, 'close');
      viewer.send(bytes);
      await closed;
    }
  } finally {
    await cleanup(fixture);
  }
});
