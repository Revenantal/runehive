import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { startBotServiceHost } from '../../tools/bot-service/service-host.mjs';
import { sendControlRequest } from '../../tools/bot-service/control-client.mjs';

test('service routes independent bot requests and stops after responding', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-host-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bots = [];
  const manager = {
    list: () => bots,
    start: (request) => {
      const bot = { name: request.name, state: 'starting', logout: 'unknown' };
      bots.push(bot);
      return bot;
    },
    stop: async (name) => {
      const bot = bots.find((item) => item.name === name);
      bot.state = 'stopped';
      return bot;
    },
    stopAll: async () => bots.map((bot) => ({ ...bot, state: 'stopped' })),
  };
  let closed;
  const closedPromise = new Promise((resolve) => {
    closed = resolve;
  });
  const host = await startBotServiceHost({ stateDirectory: directory, manager, onClosed: closed });
  const req = (message) => sendControlRequest(host.socketPath, { version: 1, ...message });
  assert.deepEqual(await req({ command: 'status' }), {
    ok: true,
    state: 'running',
    monitor: 'off',
  });
  assert.equal(
    (await req({ command: 'bot-start', name: 'Test', password: 'sample' })).bot.state,
    'starting',
  );
  assert.equal(
    (await req({ command: 'bot-start', name: 'Adrian', password: 'sample' })).bot.name,
    'Adrian',
  );
  assert.equal((await req({ command: 'bot-stop', name: 'Test' })).bot.state, 'stopped');
  assert.equal((await req({ command: 'list' })).bots[1].state, 'starting');
  assert.equal((await req({ command: 'service-stop' })).bots.length, 2);
  await closedPromise;
});
