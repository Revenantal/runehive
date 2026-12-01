/* global document, EventSource, location */
import { createMirrorSocket } from './mirror-socket.mjs';

const state = document.querySelector('#state');
// The worker connects only to the monitor's asset-only websocket proxy.
const config = { host: `${location.host}/on-demand`, secured: location.protocol === 'https:' };
const NativeWebSocket = globalThis.WebSocket;
/**
 * Carries the client's outgoing bytes to the monitor, in order, so the host can decode them
 * in lockstep. If the channel is lost the cipher cannot be resynchronized, so control stays off.
 */
function createControl() {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  const socket = new NativeWebSocket(`${scheme}://${location.host}/control`, 'runehive-control');
  socket.binaryType = 'arraybuffer';
  let queue = [];
  let queued = 0;
  let failed = false;
  /** Gives up on control permanently without affecting the game view. */
  function fail() {
    failed = true;
    queue = [];
  }
  socket.addEventListener('open', () => {
    for (const bytes of queue) socket.send(bytes);
    queue = [];
  });
  socket.addEventListener('close', fail);
  socket.addEventListener('error', fail);
  return {
    /** Sends or briefly queues one chunk of client bytes. */
    send(bytes) {
      if (failed) return;
      if (socket.readyState === NativeWebSocket.OPEN) socket.send(bytes);
      else if (socket.readyState === NativeWebSocket.CONNECTING && queued + bytes.length <= 65536) {
        queue.push(bytes);
        queued += bytes.length;
      } else fail();
    },
    /** Tells the host the client has caught up and its input may now be forwarded. */
    ready() {
      if (!failed && socket.readyState === NativeWebSocket.OPEN)
        socket.send(JSON.stringify({ type: 'ready' }));
    },
    /** Closes the channel when the viewer ends. */
    close: () => socket.close(),
  };
}
const control = createControl();
const mirror = createMirrorSocket({ onSend: (bytes) => control.send(bytes) });
globalThis.WebSocket = mirror.WebSocket;
let viewerClient = null;
let live = false;
let quietPolls = 0;
// Input is forwarded only after the replay is delivered and the client has consumed it all;
// earlier clicks would act on a scene the client has not finished reconstructing.
const readyWatch = setInterval(() => {
  const stream = viewerClient?.stream;
  if (!live || !viewerClient?.ingame || !stream) return;
  quietPolls = stream.available === 0 ? quietPolls + 1 : 0;
  if (quietPolls >= 5) {
    clearInterval(readyWatch);
    control.ready();
  }
}, 100);
const NativeWorker = globalThis.Worker;
/** Keeps on-demand asset requests directed to the existing ordinary game service. */
class AssetWorker extends NativeWorker {
  /** Rewrites only the worker's initial asset-server address, never a game login. */
  postMessage(message, ...options) {
    if (message?.type === 'init')
      message = { ...message, host: config.host, secured: config.secured };
    return super.postMessage(message, ...options);
  }
}
globalThis.Worker = AssetWorker;
globalThis.__runehiveMirrorState = 'loading';
globalThis.__runehiveReady = (client) => {
  viewerClient = client;
  setInterval(() => {
    // `wj` is the verified pinned bundle's own FPS estimate: viewer-local telemetry,
    // never an agent observation or a server message.
    if (
      globalThis.__runehiveMirrorState === 'connected' &&
      globalThis.parent !== globalThis &&
      Number.isInteger(client.wj) &&
      client.wj >= 0 &&
      client.wj <= 1000
    )
      globalThis.parent.postMessage(
        { type: 'runehive-viewer-fps', fps: client.wj },
        globalThis.location.origin,
      );
    if (globalThis.__runehiveMirrorState === 'connected' && !client.ingame) {
      globalThis.__runehiveMirrorState = 'unavailable';
      state.textContent = 'Graphical client disconnected';
      mirror.stop();
    }
  }, 500);
  void client
    .login('viewer', 'viewer', false)
    .then(() => {
      globalThis.__runehiveMirrorState = client.ingame ? 'connected' : 'unavailable';
      state.textContent = client.ingame ? '' : 'Renderer login bootstrap failed';
    })
    .catch(() => {
      globalThis.__runehiveMirrorState = 'unavailable';
      state.textContent = 'Renderer login bootstrap failed';
    });
};
const events = new EventSource('/packets');
events.onmessage = (event) => {
  try {
    const message = JSON.parse(event.data);
    if (message.type === 'frame' && typeof message.data === 'string') {
      const decoded = atob(message.data);
      const bytes = Uint8Array.from(decoded, (character) => character.charCodeAt(0));
      if (!mirror.push(bytes)) throw new Error('REPLAY_UNAVAILABLE');
    } else if (message.type === 'live') {
      live = true;
    } else if (message.type === 'unavailable') {
      throw new Error('REPLAY_UNAVAILABLE');
    } else throw new Error('INVALID_REPLAY_EVENT');
  } catch {
    globalThis.__runehiveMirrorState = 'unavailable';
    state.textContent = 'Renderer replay unavailable';
    mirror.stop();
    events.close();
    control.close();
  }
};
events.onerror = () => {
  globalThis.__runehiveMirrorState = 'unavailable';
  state.textContent = 'Renderer replay disconnected';
  mirror.stop();
  events.close();
};
try {
  const { Client } = await import('./client/client.js');
  new Client(1, true, true);
} catch {
  globalThis.__runehiveMirrorState = 'unavailable';
  state.textContent = 'Graphical client unavailable';
  mirror.stop();
  events.close();
}
