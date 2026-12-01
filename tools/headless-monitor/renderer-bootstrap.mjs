/* global document, EventSource */
import { createMirrorSocket } from './mirror-socket.mjs';

const state = document.querySelector('#state');
const config = await fetch('/renderer-config').then((response) => {
  if (!response.ok) throw new Error('RENDERER_CONFIG_UNAVAILABLE');
  return response.json();
});
if (typeof config.host !== 'string' || typeof config.secured !== 'boolean')
  throw new Error('INVALID_RENDERER_CONFIG');
const mirror = createMirrorSocket();
globalThis.WebSocket = mirror.WebSocket;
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
  setInterval(() => {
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
    } else if (message.type === 'unavailable') {
      throw new Error('REPLAY_UNAVAILABLE');
    } else throw new Error('INVALID_REPLAY_EVENT');
  } catch {
    globalThis.__runehiveMirrorState = 'unavailable';
    state.textContent = 'Renderer replay unavailable';
    mirror.stop();
    events.close();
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
