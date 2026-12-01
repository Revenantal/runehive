#!/usr/bin/env node
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { createHeadlessMonitor } from '../../packages/headless-monitor/src/index.ts';

const rawPort = process.env.RUNEHIVE_MONITOR_PORT || '4310';
const port = Number(rawPort);
if (!/^\d{1,5}$/.test(rawPort) || !Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error('INVALID_RUNEHIVE_MONITOR_PORT');
const source = readFileSync(new URL('./demo.mjs', import.meta.url), 'utf8');
const monitor = createHeadlessMonitor({ now: () => Date.now() });
const stop = new AbortController();
const server = createServer(monitor.handle);
server.listen(port, '127.0.0.1', () =>
  console.log(`Synthetic Character Monitor: http://127.0.0.1:${port}/`),
);
/** Stops the preview without starting or contacting a game server. */
function close() {
  stop.abort();
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
/** Publishes a synthetic supervised character for a few seconds. */
async function character(id, wait) {
  try {
    await delay(wait, undefined, { signal: stop.signal });
    await monitor.runCharacter(
      { id, label: `${id} (synthetic)`, script: { name: 'demo.mjs', source } },
      async (publisher) => {
        publisher.setRendererUnavailable();
        publisher.setStep('Synthetic demo: no game session or renderer is connected');
        publisher.event({
          type: 'script',
          name: 'demo',
          details: { note: 'no login or game actions' },
        });
        await delay(9000, undefined, { signal: stop.signal });
      },
    );
  } catch (error) {
    if (!stop.signal.aborted) throw error;
  }
}
try {
  while (!stop.signal.aborted) {
    await Promise.all([character('demo-1', 0), character('demo-2', 4000)]);
    if (!stop.signal.aborted) await delay(2000, undefined, { signal: stop.signal });
  }
} catch (error) {
  if (!stop.signal.aborted) throw error;
} finally {
  monitor.close();
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  process.removeListener('SIGINT', close);
  process.removeListener('SIGTERM', close);
}
