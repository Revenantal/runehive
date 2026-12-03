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

test('unexpected worker loss starts only a bounded read-only recovery generation', async (t) => {
  const { EventEmitter } = await import('node:events');
  const { createBotManager } = await import('../../tools/bot-service/bot-manager.mjs');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-auto-host-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const timers = [];
  const workers = [];
  let clock = 0;
  class Worker extends EventEmitter {
    send(message, callback) {
      this.sent = message;
      callback(null);
    }
    kill() {
      this.emit('exit', 0);
      return true;
    }
  }
  const host = await startBotServiceHost({
    stateDirectory: directory,
    recoveryDirectory: path.join(directory, 'recovery'),
    monitorEnabled: true,
    monitorPort: 0,
    automaticRecoveryOptions: {
      schedule(fn, delay) {
        const timer = { fn, delay };
        timers.push(timer);
        return timer;
      },
      unschedule() {},
    },
    createManager: (options) =>
      createBotManager({
        ...options,
        now: () => clock,
        launch: () => {
          const worker = new Worker();
          workers.push(worker);
          return worker;
        },
      }),
  });
  t.after(() => host.close());
  const req = (message) => sendControlRequest(host.socketPath, { version: 1, ...message });
  assert.equal((await req({ command: 'bot-start', name: 'Test', password: 'sample' })).ok, true);
  workers[0].emit('message', { type: 'connected' });
  workers[0].emit('exit', 1);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].delay, 11000);
  await new Promise((resolve) => setTimeout(resolve, 100));
  clock += 11000;
  await timers[0].fn();
  assert.equal(workers.length, 2);
  assert.equal(workers[1].sent.request.command, 'bot-recover');
  assert.equal(workers[1].sent.recovery, true);
  assert.equal(workers[1].sent.dev, null);
  workers[1].emit('message', { type: 'connected' });
  workers[1].emit('message', { type: 'logout', status: 'closed' });
  workers[1].emit('exit', 0);
  assert.equal(timers.length, 1, 'a connected recovery does not retry');
  assert.equal((await req({ command: 'list' })).bots[0].state, 'recovery-required');
});
