import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import net from 'node:net';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessMonitor } from '../../packages/headless-monitor/src/index.ts';
import { createMirrorTransport } from './mirror-stream.mjs';
import { attachAssetWebSocket } from './asset-websocket.mjs';
import { attachViewerControl } from './viewer-control.mjs';
import { createViewerResources } from './viewer-resources.mjs';

/** Largest script request the monitor reads; real ones are under a hundred bytes. */
const maxScriptRequestBytes = 512;

/** True when a browser page from another origin is making this request. */
function crossOrigin(request) {
  const origin = request.headers.origin;
  if (origin === undefined) return false;
  return (
    origin !== `http://${request.headers.host}` && origin !== `https://${request.headers.host}`
  );
}

/** Reads a small request body, or returns null when it is too large. */
async function readSmallBody(request) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > maxScriptRequestBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Attaches a viewer to one formal host-owned session. */
export async function startFormalAttachment({
  sourceUrl,
  characterLabel = 'Character 1',
  gameHost,
  bind = '127.0.0.1',
  port = 4310,
  scriptChoices = [],
  devGrantsEnabled = false,
  debugEnabled = false,
}) {
  if (!/^[A-Za-z0-9.:-]{1,253}$/.test(bind) || !Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error('INVALID_MONITOR_ADDRESS');
  const source = await readFile(new URL(sourceUrl), 'utf8');
  const name = basename(fileURLToPath(sourceUrl));
  if (!source.trim() || source.length > 65536 || !name.trim() || name.length > 200)
    throw new Error('INVALID_MONITOR_SCRIPT');
  const monitor = createHeadlessMonitor({ now: () => Date.now() });
  let viewerResources;
  let scriptControl = null;
  let grantControl = null;
  /** Handles a viewer's request to start or stop one of the fixed sample scripts. */
  async function handleScriptRequest(request, response) {
    response.setHeader('Cache-Control', 'no-store');
    const reply = (status, body = {}) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.method !== 'POST') return reply(405, { error: 'POST only' });
    if (
      crossOrigin(request) ||
      !String(request.headers['content-type']).startsWith('application/json')
    )
      return reply(403, { error: 'refused' });
    if (!scriptControl) return reply(503, { error: 'no session to control' });
    let message;
    try {
      const text = await readSmallBody(request);
      if (text === null) return reply(413, { error: 'too large' });
      message = JSON.parse(text);
    } catch {
      return reply(400, { error: 'invalid request' });
    }
    const valid =
      message !== null &&
      typeof message === 'object' &&
      ((message.action === 'start' && scriptChoices.includes(message.script)) ||
        message.action === 'stop');
    if (!valid) return reply(400, { error: 'unknown action or script' });
    try {
      await scriptControl(message.action, message.script);
      return reply(200, { ok: true });
    } catch {
      return reply(500, { error: 'the script did not change' });
    }
  }
  /** Handles a bounded dev-only grant request without accepting a target account. */
  async function handleGrantRequest(request, response) {
    response.setHeader('Cache-Control', 'no-store');
    const reply = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.method !== 'POST') return reply(405, { error: 'POST only' });
    if (
      crossOrigin(request) ||
      !String(request.headers['content-type']).startsWith('application/json')
    )
      return reply(403, { error: 'refused' });
    if (!devGrantsEnabled || !grantControl) return reply(503, { error: 'dev grants unavailable' });
    let message;
    try {
      const text = await readSmallBody(request);
      if (text === null) return reply(413, { error: 'too large' });
      message = JSON.parse(text);
    } catch {
      return reply(400, { error: 'invalid request' });
    }
    if (
      !message ||
      typeof message !== 'object' ||
      typeof message.item !== 'string' ||
      !/^[a-z0-9_]{1,80}$/.test(message.item) ||
      !Number.isSafeInteger(message.count) ||
      message.count < 1 ||
      message.count > 2147483647
    )
      return reply(400, { error: 'invalid item or count' });
    try {
      const result = await grantControl(message.item, message.count);
      return reply(200, result);
    } catch {
      return reply(503, { error: 'grant unavailable' });
    }
  }
  const server = createServer((request, response) => {
    if (request.url === '/dev-grant') {
      void handleGrantRequest(request, response).catch(() => {
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
    } else if (request.url === '/script') {
      void handleScriptRequest(request, response).catch(() => {
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
    } else if (viewerResources?.accepts(request.url)) {
      void viewerResources.handle(request, response).catch(() => {
        if (!response.headersSent) response.writeHead(500);
        response.destroy();
      });
    } else monitor.handle(request, response);
  });
  const assetProxy = attachAssetWebSocket(server, { gameHost });
  const control = attachViewerControl(server, {
    onEvent: (input) => {
      if (running) publisher?.event({ ...input, source: 'viewer' });
    },
  });
  // Unknown upgrade paths are closed here; known ones are handled by their own modules.
  server.on('upgrade', (request, socket) => {
    if (request.url !== '/on-demand' && request.url !== '/control') socket.destroy();
  });
  let publisher;
  let finish;
  let mirror;
  let unsubscribe;
  let rendererAllowed = true;
  let lastPositionKey = '';
  let running = true;
  const lifetime = new Promise((resolve) => {
    finish = resolve;
  });
  const task = monitor.runCharacter(
    {
      id: 'character-1',
      label: characterLabel,
      script: { name, source },
      scriptChoices,
      devGrantsEnabled,
      debugEnabled,
    },
    async (character) => {
      publisher = character;
      character.setSession('connecting');
      character.setStep('Connecting one ordinary-player session');
      await lifetime;
    },
  );
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, bind, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
  } catch (error) {
    finish();
    await task;
    monitor.close();
    assetProxy.close();
    control.close();
    throw error;
  }
  server.on('error', () => {
    if (running) publisher.setRendererUnavailable();
  });
  const address = server.address();
  const shownBind = net.isIP(bind) === 6 ? `[${bind}]` : bind;
  const url = `http://${shownBind}:${address.port}/`;
  console.log(
    `Character Monitor listening on ${url}. Anyone who can reach it can view and control this character; it has no authentication.`,
  );
  return Object.freeze({
    url,
    snapshot: () => monitor.snapshot(),
    /** Taps only the bot's incoming transport and keeps outgoing traffic private. */
    wrapTransport(transport, clientSeed) {
      mirror = createMirrorTransport(transport, clientSeed, undefined, {
        omitLastLogin: true,
      });
      viewerResources = createViewerResources({ mirror, gameHost });
      unsubscribe = mirror.subscribe((event) => {
        if (event.type === 'unavailable' && running) {
          rendererAllowed = false;
          publisher.setRendererUnavailable();
          publisher.event({ type: 'renderer', name: 'replay-unavailable', level: 'warning' });
        }
      });
      return mirror.transport;
    },
    /** Publishes an observation already obtained by the bot, noting each new tile. */
    setPosition: (position) => {
      if (!running) return;
      publisher.setPosition(position);
      const key = position.status === 'known' ? JSON.stringify(position.tile) : position.status;
      if (key === lastPositionKey) return;
      lastPositionKey = key;
      publisher.event({
        type: 'position',
        name: 'observed',
        details: position.status === 'known' ? { ...position.tile } : { status: position.status },
      });
    },
    /** Supplies the session's human-input writer; pass null when the session ends. */
    setControl: (writer) => control.setForward(writer),
    /** Supplies the handler for viewer start and stop requests; pass null when the session ends. */
    setScriptControl: (handler) => {
      scriptControl = handler;
    },
    /** Enables the host-owned dev grant handler only during the session. */
    setGrantControl: (handler) => {
      grantControl = handler;
    },
    /** Marks this run as unsuitable for clean agent evidence. */
    markDevGrant: () => {
      if (running) publisher.markDevGrant();
    },
    /** Shows the running script, or null once it stops. */
    setScript: (script) => {
      if (running) publisher.setScript(script);
    },
    /** Publishes the latest bounded, advisory debugger snapshot. */
    setDebug: (value) => {
      if (running) publisher.setDebug(value);
    },
    /** Displays optional host-provided progress. */
    setStep: (step) => {
      if (running) publisher.setStep(step);
    },
    /** Records optional host-provided narrative events. */
    record: (text, level) => {
      if (running) publisher.record(text, level);
    },
    /** Records one structured host-provided event. */
    event: (input) => {
      if (running) publisher.event(input);
    },
    /** Starts the renderer asynchronously after the existing login is accepted. */
    connected() {
      if (!running) return;
      publisher.setSession('active');
      publisher.event({ type: 'session', name: 'accepted', level: 'success' });
      if (!mirror || mirror.status() !== 'recording' || !rendererAllowed) {
        publisher.setRendererUnavailable();
        return;
      }
      publisher.event({ type: 'renderer', name: 'replay-recording' });
      publisher.setViewerAvailable();
    },
    /** Marks game-session continuity unavailable without stopping the bot. */
    setSession(status) {
      if (running) publisher.setSession(status);
    },
    /** Disposes viewer resources without managing the game session itself. */
    async stop() {
      if (!running) return;
      running = false;
      unsubscribe?.();
      finish();
      await task;
      monitor.close();
      assetProxy.close();
      control.close();
      server.closeAllConnections();
      if (server.listening) await new Promise((resolve) => server.close(resolve));
    },
  });
}
