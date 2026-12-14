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
  assert.equal(workers[1].sent.dev, false);
  workers[1].emit('message', { type: 'connected' });
  workers[1].emit('message', { type: 'logout', status: 'closed' });
  workers[1].emit('exit', 0);
  assert.equal(timers.length, 1, 'a connected recovery does not retry');
  assert.equal((await req({ command: 'list' })).bots[0].state, 'recovery-required');
});

test('service shares one staff session across workers and preserves pending grant markers', async (t) => {
  const { EventEmitter } = await import('node:events');
  const { randomUUID } = await import('node:crypto');
  const { createBotManager } = await import('../../tools/bot-service/bot-manager.mjs');
  const { createDevGrantSession } =
    await import('../../tools/headless-client/staff-grant-session.mjs');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-grant-host-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workers = [];
  let clock = 0;
  let connections = 0;
  let closed = 0;
  const writes = [];
  const reads = [new Uint8Array(9), new Uint8Array(8), Uint8Array.of(2), Uint8Array.of(2, 0)];
  class Worker extends EventEmitter {
    messages = [];
    send(message, callback) {
      this.messages.push(message);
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
    devGrants: true,
    devCredentials: { account: 'staff', password: 'synthetic' },
    devGrantExpectedItems: { bronze_axe: 777 },
    grantFetcher: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array(40).buffer }),
    createGrantSession: (options) =>
      createDevGrantSession({
        ...options,
        random: (n) => Buffer.alloc(n),
        connect: () => {
          connections++;
          return {};
        },
        makeTransport: () => ({
          write: async (bytes) => writes.push(Buffer.from(bytes)),
          readExactly: async () => reads.shift(),
          close: () => {
            closed++;
          },
        }),
      }),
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
  for (const name of ['Test', 'Other']) {
    assert.equal((await req({ command: 'bot-start', name, password: 'sample' })).ok, true);
    const worker = workers.at(-1);
    assert.equal(worker.messages[0].dev, true);
    assert.equal(JSON.stringify(worker.messages[0]).includes('synthetic'), false);
    worker.emit('message', { type: 'connected' });
    const actionId = randomUUID();
    worker.emit('message', {
      type: 'recovery-interaction',
      requestId: randomUUID(),
      operation: 'begin',
      actionId,
      category: 'debug-grant',
    });
    const requestId = randomUUID();
    worker.emit('message', {
      type: 'dev-grant',
      requestId,
      actionId,
      item: 'bronze_axe',
      count: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(worker.messages.find((item) => item.requestId === requestId).result, {
      status: 'submitted',
      expectedItem: 777,
    });
    assert.equal(
      (await req({ command: 'bot-evidence', name })).evidence.pending[0].category,
      'debug-grant',
    );
    clock += 2000;
  }
  assert.equal(connections, 1);
  assert.equal(writes.length, 4);
  assert.match(writes[2].toString('ascii'), /giveother Test bronze_axe 1/);
  assert.match(writes[3].toString('ascii'), /giveother Other bronze_axe 1/);
  await host.close();
  assert.equal(closed, 1);
});

test('worker cancellation, death and service shutdown abort correlated host grants', async (t) => {
  const { EventEmitter } = await import('node:events');
  const { randomUUID } = await import('node:crypto');
  const { createBotManager } = await import('../../tools/bot-service/bot-manager.mjs');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-grant-cancel-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workers = [];
  const signals = [];
  let clock = 0;
  let sessionClosed = false;
  class Worker extends EventEmitter {
    messages = [];
    send(message, callback) {
      this.messages.push(message);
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
    devGrants: true,
    devCredentials: { account: 'staff', password: 'synthetic' },
    grantFetcher: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array(40).buffer }),
    createGrantSession: () => ({
      grant: ({ signal }) =>
        new Promise((resolve) => {
          signals.push(signal);
          if (signal.aborted) resolve({ status: 'unknown' });
          else
            signal.addEventListener('abort', () => resolve({ status: 'unknown' }), { once: true });
        }),
      close: () => {
        sessionClosed = true;
      },
    }),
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
  for (const [index, name] of ['Test', 'Other', 'Third'].entries()) {
    assert.equal((await req({ command: 'bot-start', name, password: 'sample' })).ok, true);
    const worker = workers[index];
    worker.emit('message', { type: 'connected' });
    const actionId = randomUUID();
    worker.emit('message', {
      type: 'recovery-interaction',
      requestId: randomUUID(),
      operation: 'begin',
      actionId,
      category: 'debug-grant',
    });
    const requestId = randomUUID();
    worker.emit('message', {
      type: 'dev-grant',
      requestId,
      actionId,
      item: 'bronze_axe',
      count: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(signals[index].aborted, false);
    if (index === 0) worker.emit('message', { type: 'dev-grant-cancel', requestId });
    if (index === 1) worker.emit('exit', 1);
    if (index === 2) await host.close();
    assert.equal(signals[index].aborted, true);
    clock += 2000;
  }
  assert.equal(sessionClosed, true);
  const { createRecoveryStore } = await import('../../tools/bot-service/recovery-store.mjs');
  const store = createRecoveryStore(path.join(directory, 'recovery'));
  for (const name of ['test', 'other', 'third'])
    assert.equal(store.read(name).pending[0].category, 'debug-grant');
});
