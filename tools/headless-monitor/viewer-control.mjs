import { WebSocketServer } from 'ws';
import { Isaac } from '../../packages/headless-client/src/protocol/isaac.ts';
import { PacketStream } from '../../packages/headless-client/src/protocol/packet-stream.ts';
import { CLIENT_PACKETS } from '../../packages/headless-client/src/protocol/client-packets.ts';
import {
  isHumanIntent,
  validateHumanPacket,
} from '../../packages/headless-client/src/protocol/human-input.ts';

const maximumConnections = 16;
const maximumMessageBytes = 16 * 1024;
/** Packets the graphical client emits on its own; they are dropped without comment. */
const housekeeping = /^(NO_TIMEOUT|IDLE_TIMER|EVENT_|ANTICHEAT_|MAP_BUILD_COMPLETE)/;

/**
 * Adds the viewer control endpoint to the monitor's HTTP server. Each viewer's graphical
 * client sends every outgoing byte, in order, so its zero-seed opcode cipher stays in
 * lockstep. The host decodes each stream, keeps only allow-listed intent packets after a
 * structural check, and hands them to the session's own writer; the viewer never touches
 * the game connection, and its bytes are never relayed as received.
 */
export function attachViewerControl(
  server,
  {
    onEvent = () => {},
    maximumPerSecond = 20,
    now = () => Date.now(),
    path = '/control',
    canAccept = () => true,
  } = {},
) {
  if (
    path !== '/control' &&
    (typeof path !== 'string' ||
      !/^\/runs\/[A-Za-z0-9_-]{1,64}\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\/control$/.test(
        path,
      ))
  )
    throw new Error('INVALID_CONTROL_PATH');
  if (!Number.isSafeInteger(maximumPerSecond) || maximumPerSecond < 1 || maximumPerSecond > 200)
    throw new Error('INVALID_CONTROL_LIMIT');
  const serverSocket = new WebSocketServer({
    noServer: true,
    maxPayload: maximumMessageBytes,
    perMessageDeflate: false,
  });
  const connections = new Set();
  let forward = null;
  let stopped = false;
  let nextViewer = 1;
  /** Whether a browser page from another origin is trying to reach this endpoint. */
  function crossOrigin(request) {
    const origin = request.headers.origin;
    if (origin === undefined) return false;
    return (
      origin !== `http://${request.headers.host}` && origin !== `https://${request.headers.host}`
    );
  }
  /** Accepts only the fixed control path from the monitor's own origin. */
  function upgrade(request, socket, head) {
    if (request.url !== path) return;
    let permitted = false;
    try {
      permitted = canAccept() === true;
    } catch {
      // A failing monitor limit check must not affect bot sessions.
    }
    if (
      stopped ||
      connections.size >= maximumConnections ||
      !permitted ||
      crossOrigin(request) ||
      request.headers['sec-websocket-protocol'] !== 'runehive-control'
    ) {
      socket.destroy();
      return;
    }
    serverSocket.handleUpgrade(request, socket, head, (viewer) => {
      const id = `viewer-${nextViewer++}`;
      connections.add(viewer);
      const decoder = new PacketStream(new Isaac([0, 0, 0, 0]), CLIENT_PACKETS, 255);
      let ready = false;
      let windowStart = now();
      let windowCount = 0;
      let throttled = false;
      const blocked = new Set();
      viewer.on('close', () => connections.delete(viewer));
      viewer.on('error', () => viewer.terminate());
      /** Ends one viewer's control without affecting the bot or other viewers. */
      function fail(name) {
        onEvent({
          type: 'human-input',
          name,
          details: { viewer: id },
          level: 'warning',
        });
        viewer.close(1008);
      }
      /** Applies the allow-list, structure check and rate limit to one decoded packet. */
      function accept(packet, batch) {
        if (!ready || !forward || housekeeping.test(packet.name)) return;
        if (!isHumanIntent(packet.opcode)) {
          if (!blocked.has(packet.name)) {
            blocked.add(packet.name);
            onEvent({
              type: 'human-input',
              name: 'blocked',
              details: { viewer: id, packet: packet.name },
              level: 'warning',
            });
          }
          return;
        }
        if (!validateHumanPacket(packet)) {
          onEvent({
            type: 'human-input',
            name: 'invalid',
            details: { viewer: id, packet: packet.name },
            level: 'warning',
          });
          return;
        }
        const time = now();
        if (time - windowStart >= 1000) {
          windowStart = time;
          windowCount = 0;
          throttled = false;
        }
        if (++windowCount > maximumPerSecond) {
          if (!throttled) {
            throttled = true;
            onEvent({
              type: 'human-input',
              name: 'throttled',
              details: { viewer: id, limit: maximumPerSecond },
              level: 'warning',
            });
          }
          return;
        }
        batch.push(packet);
      }
      viewer.on('message', (data, binary) => {
        if (!binary) {
          let message;
          try {
            message = JSON.parse(data.toString('utf8'));
          } catch {
            fail('invalid-message');
            return;
          }
          if (message?.type === 'ready' && !ready) {
            ready = true;
            onEvent({ type: 'human-input', name: 'viewer-ready', details: { viewer: id } });
          } else fail('invalid-message');
          return;
        }
        const packets = decoder.push(Buffer.from(data));
        const batch = [];
        for (const packet of packets) accept(packet, batch);
        if (decoder.error) {
          fail('framing-lost');
          return;
        }
        if (batch.length === 0 || !forward) return;
        const names = [...new Set(batch.map((packet) => packet.name))].join(',').slice(0, 200);
        const send = forward;
        // The session frames and writes synchronously when called, preserving this order.
        void send(batch.map(({ opcode, payload }) => ({ opcode, payload })))
          .then((result) => {
            onEvent({
              type: 'human-input',
              name: result?.status === 'sent' ? 'forwarded' : 'refused',
              details: { viewer: id, packets: batch.length, kinds: names },
              level: result?.status === 'sent' ? 'info' : 'warning',
            });
          })
          .catch(() => {
            onEvent({
              type: 'human-input',
              name: 'failed',
              details: { viewer: id, packets: batch.length, kinds: names },
              level: 'error',
            });
          });
      });
    });
  }
  server.on('upgrade', upgrade);
  return Object.freeze({
    /** Supplies or removes the host's writer; without one every packet is dropped. */
    setForward(writer) {
      forward = typeof writer === 'function' ? writer : null;
    },
    /** Number of connected control viewers. */
    connections: () => connections.size,
    /** Closes every control connection without affecting the bot's session. */
    close() {
      if (stopped) return;
      stopped = true;
      forward = null;
      server.off('upgrade', upgrade);
      for (const connection of connections) connection.terminate();
      serverSocket.close();
    },
  });
}
