import WebSocket, { WebSocketServer } from 'ws';

const maximumBufferedBytes = 1024 * 1024;
const maximumConnections = 16;

/** Adds an asset-only websocket endpoint to the monitor's existing HTTP server. */
export function attachAssetWebSocket(server, { gameHost, gamePort = 8888 }) {
  if (
    !/^[A-Za-z0-9.:-]{1,253}$/.test(gameHost) ||
    !Number.isInteger(gamePort) ||
    gamePort < 1 ||
    gamePort > 65535
  )
    throw new Error('INVALID_ASSET_PROXY_TARGET');
  const serverSocket = new WebSocketServer({
    noServer: true,
    maxPayload: 4096,
    perMessageDeflate: false,
  });
  const connections = new Set();
  let stopped = false;
  const host = gameHost.includes(':') ? `[${gameHost}]` : gameHost;
  /** Accepts only the fixed asset endpoint and binary protocol. */
  function upgrade(request, socket, head) {
    // Other upgrade paths belong to other handlers; the host closes unknown ones.
    if (request.url !== '/on-demand') return;
    if (
      stopped ||
      connections.size >= maximumConnections ||
      request.headers['sec-websocket-protocol'] !== 'binary'
    ) {
      socket.destroy();
      return;
    }
    serverSocket.handleUpgrade(request, socket, head, (viewer) => {
      connections.add(viewer);
      const upstream = new WebSocket(`ws://${host}:${gamePort}/`, 'binary', {
        maxPayload: maximumBufferedBytes,
        perMessageDeflate: false,
        handshakeTimeout: 5000,
      });
      let closed = false;
      let handshake = false;
      let pending = Buffer.alloc(0);
      let queued = [];
      let queuedBytes = 0;
      const handshakeTimeout = setTimeout(() => close(), 5000);
      /** Terminates both halves on malformed traffic, backpressure, or closure. */
      function close() {
        if (closed) return;
        closed = true;
        clearTimeout(handshakeTimeout);
        connections.delete(viewer);
        queued = [];
        viewer.terminate();
        upstream.terminate();
      }
      viewer.on('error', close);
      viewer.on('close', close);
      upstream.on('error', close);
      upstream.on('close', close);
      upstream.on('open', () => {
        for (const bytes of queued) upstream.send(bytes);
        queued = [];
        queuedBytes = 0;
      });
      viewer.on('message', (data, binary) => {
        if (closed || !binary) return close();
        let bytes = Buffer.from(data);
        if (!handshake) {
          if (bytes.length === 0 || bytes[0] !== 15) return close();
          handshake = true;
          clearTimeout(handshakeTimeout);
          bytes = bytes.subarray(1);
          if (upstream.readyState === WebSocket.OPEN) upstream.send(Buffer.of(15));
          else {
            queued.push(Buffer.of(15));
            queuedBytes++;
          }
        }
        pending = Buffer.concat([pending, bytes]);
        const complete = pending.length - (pending.length % 4);
        for (let i = 0; i < complete; i += 4) {
          if (pending[i] > 3 || pending[i + 3] > 2) return close();
        }
        const requests = pending.subarray(0, complete);
        pending = Buffer.from(pending.subarray(complete));
        if (requests.length) {
          if (upstream.readyState === WebSocket.OPEN) {
            if (upstream.bufferedAmount + requests.length > maximumBufferedBytes) return close();
            upstream.send(requests);
          } else {
            queuedBytes += requests.length;
            if (queuedBytes > maximumBufferedBytes) return close();
            queued.push(Buffer.from(requests));
          }
        }
      });
      upstream.on('message', (data, binary) => {
        if (
          closed ||
          !binary ||
          viewer.readyState !== WebSocket.OPEN ||
          viewer.bufferedAmount + data.length > maximumBufferedBytes
        )
          return close();
        viewer.send(data, { binary: true });
      });
    });
  }
  server.on('upgrade', upgrade);
  return Object.freeze({
    /** Closes all relays without affecting the bot's game connection. */
    close() {
      if (stopped) return;
      stopped = true;
      server.off('upgrade', upgrade);
      for (const connection of connections) connection.terminate();
      serverSocket.close();
    },
  });
}
