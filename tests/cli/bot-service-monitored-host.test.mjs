import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { startBotServiceHost } from '../../tools/bot-service/service-host.mjs';
import { sendControlRequest } from '../../tools/bot-service/control-client.mjs';

test('service binds each monitored worker to its own scoped viewer and script control', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-monitored-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const calls = [];
  const bots = [];
  const host = await startBotServiceHost({
    stateDirectory: directory,
    monitorEnabled: true,
    monitorPort: 0,
    createManager({ onMonitorMessage }) {
      return {
        start(request, options) {
          const bot = { name: request.name, run: options.run, state: 'running', logout: 'unknown' };
          bots.push(bot);
          onMonitorMessage(bot, { type: 'monitor-replay', replay: { type: 'begin', sequence: 0 } });
          onMonitorMessage(bot, {
            type: 'monitor-replay',
            replay: { type: 'frame', sequence: 1, data: 'AQ==' },
          });
          onMonitorMessage(bot, { type: 'monitor-connected' });
          return bot;
        },
        list: () => bots,
        stop: async (name) => {
          const bot = bots.find((item) => item.name === name);
          onMonitorMessage(bot, { type: 'worker-exit' });
          return { ...bot, state: 'stopped' };
        },
        stopAll: async () => bots.map((bot) => ({ ...bot, state: 'stopped' })),
        monitorCommand: async (name, run, command) => {
          calls.push({ name, run, command });
          return { status: 'sent' };
        },
        stopMonitoring() {},
      };
    },
  });
  t.after(() => host.close());
  const request = (message) => sendControlRequest(host.socketPath, { version: 1, ...message });
  const status = await request({ command: 'status' });
  assert.equal(status.monitor, 'running');
  const a = (await request({ command: 'bot-start', name: 'Test', password: 'sample' })).bot;
  const b = (await request({ command: 'bot-start', name: 'Adrian', password: 'sample' })).bot;
  const prefix = (bot) =>
    `/runs/bot-${createHash('sha256').update(bot.name.toLowerCase()).digest('hex').slice(0, 32)}/${bot.run}`;
  const response = await fetch(new URL(`${prefix(a)}/script`, status.monitorUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'start', script: 'general/idle.mjs' }),
  });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'Test');
  assert.equal((await fetch(new URL(`${prefix(b)}/replay-info`, status.monitorUrl))).status, 200);
  await request({ command: 'bot-stop', name: 'Test' });
  assert.equal((await fetch(new URL(`${prefix(a)}/script`, status.monitorUrl))).status, 404);
  assert.equal((await fetch(new URL(`${prefix(b)}/replay-info`, status.monitorUrl))).status, 200);
});
