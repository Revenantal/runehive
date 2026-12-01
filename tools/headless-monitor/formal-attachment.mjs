import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import net from 'node:net';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHeadlessMonitor } from '../../packages/headless-monitor/src/index.ts';
import { createMirrorTransport } from './mirror-stream.mjs';
import { startGameRenderer } from './game-renderer.mjs';
import { rendererFailureText } from './renderer-diagnostics.mjs';

/** Attaches a read-only viewer to one formal host-owned session. */
export async function startFormalAttachment({
  sourceUrl,
  gameHost,
  bind = '127.0.0.1',
  port = 4310,
  startRenderer = startGameRenderer,
}) {
  if (!/^[A-Za-z0-9.:-]{1,253}$/.test(bind) || !Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error('INVALID_MONITOR_ADDRESS');
  const source = await readFile(new URL(sourceUrl), 'utf8');
  const name = basename(fileURLToPath(sourceUrl));
  if (!source.trim() || source.length > 65536 || !name.trim() || name.length > 200)
    throw new Error('INVALID_MONITOR_SCRIPT');
  const monitor = createHeadlessMonitor();
  const server = createServer(monitor.handle);
  let publisher;
  let finish;
  let mirror;
  let unsubscribe;
  let rendererPromise;
  let rendererAllowed = true;
  let running = true;
  const lifetime = new Promise((resolve) => {
    finish = resolve;
  });
  const task = monitor.runCharacter(
    { id: 'character-1', label: 'Character 1', script: { name, source } },
    async (character) => {
      publisher = character;
      character.setSession('connecting');
      character.setStep('Connecting one ordinary-player session');
      await lifetime;
    },
  );
  /** Reports renderer failure without interrupting the bot session. */
  function unavailable(reason) {
    if (!running || !rendererAllowed) return;
    rendererAllowed = false;
    publisher.setRendererUnavailable();
    const message = rendererFailureText(reason);
    publisher.record(`Graphical renderer unavailable: ${message}`, 'error');
    console.error(`Character Monitor: ${message}`);
  }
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
    throw error;
  }
  server.on('error', () => unavailable('UNKNOWN'));
  const address = server.address();
  const shownBind = net.isIP(bind) === 6 ? `[${bind}]` : bind;
  const url = `http://${shownBind}:${address.port}/`;
  console.log(`Character Monitor listening on ${url} (read-only, no authentication)`);
  return Object.freeze({
    url,
    snapshot: () => monitor.snapshot(),
    /** Taps only the bot's incoming transport and keeps outgoing traffic private. */
    wrapTransport(transport, clientSeed) {
      mirror = createMirrorTransport(transport, clientSeed);
      unsubscribe = mirror.subscribe((event) => {
        if (event.type === 'unavailable' && running) {
          rendererAllowed = false;
          publisher.setRendererUnavailable();
          publisher.record('Viewer packet replay unavailable', 'warning');
        }
      });
      return mirror.transport;
    },
    /** Publishes an observation already obtained by the bot. */
    setPosition: (position) => {
      if (running) publisher.setPosition(position);
    },
    /** Displays optional host-provided progress. */
    setStep: (step) => {
      if (running) publisher.setStep(step);
    },
    /** Records optional host-provided events. */
    record: (text, level) => {
      if (running) publisher.record(text, level);
    },
    /** Starts the renderer asynchronously after the existing login is accepted. */
    connected() {
      if (!running) return;
      publisher.setSession('active');
      publisher.record('Ordinary-player session accepted', 'success');
      if (!mirror || mirror.status() !== 'recording' || !rendererAllowed) {
        publisher.setRendererUnavailable();
        return;
      }
      publisher.record('Viewer packet replay recording; renderer not connected');
      rendererPromise = Promise.resolve()
        .then(() =>
          startRenderer({
            mirror,
            gameHost,
            onFrame: (png) => {
              if (running && rendererAllowed) publisher.setFrame(png);
            },
            onUnavailable: unavailable,
          }),
        )
        .catch((error) => {
          unavailable(error instanceof Error ? error.message : 'UNKNOWN');
          return null;
        });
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
      try {
        const renderer = await rendererPromise;
        await renderer?.stop();
      } finally {
        finish();
        await task;
        monitor.close();
        if (server.listening) await new Promise((resolve) => server.close(resolve));
      }
    },
  });
}
