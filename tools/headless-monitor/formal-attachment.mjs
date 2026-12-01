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

/** Attaches a read-only viewer to one formal host-owned session. */
export async function startFormalAttachment({
  sourceUrl,
  characterLabel = 'Character 1',
  gameHost,
  bind = '127.0.0.1',
  port = 4310,
}) {
  if (!/^[A-Za-z0-9.:-]{1,253}$/.test(bind) || !Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error('INVALID_MONITOR_ADDRESS');
  const source = await readFile(new URL(sourceUrl), 'utf8');
  const name = basename(fileURLToPath(sourceUrl));
  if (!source.trim() || source.length > 65536 || !name.trim() || name.length > 200)
    throw new Error('INVALID_MONITOR_SCRIPT');
  const monitor = createHeadlessMonitor({ now: () => Date.now() });
  let viewerResources;
  const server = createServer((request, response) => {
    if (viewerResources?.accepts(request.url)) {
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
    { id: 'character-1', label: characterLabel, script: { name, source } },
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
