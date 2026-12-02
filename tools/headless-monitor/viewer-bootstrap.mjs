/* global document, EventSource, location */
import { createMirrorSocket } from './mirror-socket.mjs';
import { createViewerSynchronization, viewerRunPrefix } from './viewer-synchronization.mjs';

const state = document.querySelector('#state');
const syncMessage = document.querySelector('#sync-message');
const progressBar = document.querySelector('#sync-progress');
const canvas = document.querySelector('#canvas');
const synchronization = createViewerSynchronization();
const runPrefix = viewerRunPrefix(location.pathname);
if (runPrefix === null) throw new Error('INVALID_VIEWER_PATH');
/** Keeps a failed viewer masked instead of displaying a partial or stale replay. */
function showUnavailable(message) {
  synchronization.fail();
  canvas.style.visibility = 'hidden';
  state.hidden = false;
  state.style.display = 'grid';
  syncMessage.textContent = message;
  progressBar.hidden = true;
}
// The worker connects only to the monitor's asset-only websocket proxy.
const config = { host: `${location.host}/on-demand`, secured: location.protocol === 'https:' };
const NativeWebSocket = globalThis.WebSocket;
const moment = new URLSearchParams(location.search).get('at');
const historical = moment !== null;
/**
 * Carries the client's outgoing bytes to the monitor, in order, so the host can decode them
 * in lockstep. If the channel is lost the cipher cannot be resynchronized, so control stays off.
 */
function createControl() {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  const socket = new NativeWebSocket(
    `${scheme}://${location.host}${runPrefix}/control`,
    'runehive-control',
  );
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
// Historical clients never open the live input channel, even after catching up.
const control = historical ? { send() {}, ready() {}, close() {} } : createControl();
const mirror = createMirrorSocket({ onSend: (bytes) => control.send(bytes) });
globalThis.WebSocket = mirror.WebSocket;
let viewerClient = null;
// The marker and drained input buffer are the current catch-up heuristic, not proof that
// client-side animations or asset loading have finished. Input stays gated until the same point.
const readyWatch = setInterval(() => {
  const stream = viewerClient?.stream;
  const result = synchronization.poll(viewerClient?.ingame === true, stream?.available);
  if (result === 'synchronizing') {
    const progress = synchronization.progress();
    if (progress === null) progressBar.removeAttribute('value');
    else progressBar.value = progress;
  }
  if (result === 'ready') {
    clearInterval(readyWatch);
    state.hidden = true;
    state.style.display = 'none';
    canvas.style.visibility = 'visible';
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
        { type: 'runehive-viewer-fps', fps: client.wj, runPrefix },
        globalThis.location.origin,
      );
    if (globalThis.__runehiveMirrorState === 'connected' && !client.ingame) {
      globalThis.__runehiveMirrorState = 'unavailable';
      showUnavailable('Graphical client disconnected');
      mirror.stop();
    }
  }, 500);
  void client
    .login('viewer', 'viewer', false)
    .then(() => {
      globalThis.__runehiveMirrorState = client.ingame ? 'connected' : 'unavailable';
      if (!client.ingame) showUnavailable('Renderer login bootstrap failed');
    })
    .catch(() => {
      globalThis.__runehiveMirrorState = 'unavailable';
      showUnavailable('Renderer login bootstrap failed');
    });
};
const events = new EventSource(
  historical ? `${runPrefix}/packets?at=${encodeURIComponent(moment)}` : `${runPrefix}/packets`,
);
events.onmessage = (event) => {
  try {
    const message = JSON.parse(event.data);
    if (message.type === 'frame' && typeof message.data === 'string') {
      const decoded = atob(message.data);
      const bytes = Uint8Array.from(decoded, (character) => character.charCodeAt(0));
      synchronization.frame(bytes.length);
      if (!mirror.push(bytes)) throw new Error('REPLAY_UNAVAILABLE');
    } else if (message.type === 'live') {
      synchronization.live();
    } else if (message.type === 'unavailable') {
      throw new Error('REPLAY_UNAVAILABLE');
    } else throw new Error('INVALID_REPLAY_EVENT');
  } catch {
    globalThis.__runehiveMirrorState = 'unavailable';
    showUnavailable('Renderer replay unavailable');
    mirror.stop();
    events.close();
    control.close();
  }
};
events.onerror = () => {
  globalThis.__runehiveMirrorState = 'unavailable';
  showUnavailable('Renderer replay disconnected');
  mirror.stop();
  events.close();
};
try {
  const { Client } = await import('./client/client.js');
  new Client(1, true, true);
} catch {
  globalThis.__runehiveMirrorState = 'unavailable';
  showUnavailable('Graphical client unavailable');
  mirror.stop();
  events.close();
}
