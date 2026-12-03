import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRecoveryStore } from '../../tools/bot-service/recovery-store.mjs';
import { createBotManager } from '../../tools/bot-service/bot-manager.mjs';

class Worker extends EventEmitter {
  send(message, callback) {
    this.message = message;
    callback(null);
  }
  kill() {
    return true;
  }
}
const request = (command = 'bot-start') => ({
  version: 1,
  command,
  name: 'Test',
  password: 'sample',
});
function setup(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'runehive-recovery-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = createRecoveryStore(path.join(root, 'recovery'));
  const workers = [];
  let now = 0;
  const manager = () =>
    createBotManager({
      recoveryStore: store,
      now: () => now,
      launch: () => {
        const worker = new Worker();
        workers.push(worker);
        return worker;
      },
    });
  return {
    root,
    store,
    workers,
    manager,
    advance: () => {
      now += 3000;
    },
  };
}

test('a crash before connection notification still blocks after manager restart', (t) => {
  const { root, store, workers, manager, advance } = setup(t);
  const first = manager();
  first.start(request());
  workers[0].emit('exit', 1);
  advance();
  const second = manager();
  assert.equal(second.list()[0].state, 'recovery-required');
  assert.throws(() => second.start(request()), { message: 'RECOVERY_REQUIRED' });
  assert.equal(store.read('test').name, 'test');
  const [file] = readdirSync(path.join(root, 'recovery'));
  assert.equal(readFileSync(path.join(root, 'recovery', file), 'utf8').includes('sample'), false);
});

test('a clean action-free closed session clears its marker; any action preserves it', (t) => {
  const { store, workers, manager, advance } = setup(t);
  const first = manager();
  first.start(request());
  workers[0].emit('message', { type: 'connected' });
  workers[0].emit('message', { type: 'logout', status: 'closed' });
  workers[0].emit('exit', 0);
  assert.equal(store.read('test'), null);
  advance();
  first.start(request());
  workers[1].emit('message', { type: 'connected' });
  workers[1].emit('message', { type: 'action-attempted' });
  workers[1].emit('message', { type: 'logout', status: 'closed' });
  workers[1].emit('exit', 0);
  assert.ok(store.read('test'));
  assert.equal(first.list()[0].state, 'recovery-required');
});

test('recovery runs preserve the original marker and require explicit acknowledgement', (t) => {
  const { root, store, workers, manager, advance } = setup(t);
  const first = manager();
  const initial = first.start(request());
  workers[0].emit('exit', 1);
  advance();
  assert.throws(() => first.start(request('bot-recover')), {
    message: 'RECOVERY_MONITOR_REQUIRED',
  });
  const observed = first.start(request('bot-recover'), { monitor: true });
  assert.notEqual(observed.run, initial.run);
  assert.equal(workers[1].message.recovery, true);
  assert.equal(workers[1].message.dev, null);
  assert.throws(() => first.acknowledge('TEST'), { message: 'BOT_ALREADY_ACTIVE' });
  workers[1].emit('message', { type: 'connected' });
  workers[1].emit('message', { type: 'logout', status: 'closed' });
  workers[1].emit('exit', 0);
  assert.equal(store.read('test').run, initial.run);
  assert.equal(first.acknowledge('test').logout, 'unknown');
  assert.equal(store.read('test'), null);
  const archived = readdirSync(path.join(root, 'recovery', 'acknowledged'));
  assert.equal(archived.length, 1);
  assert.equal(
    JSON.parse(readFileSync(path.join(root, 'recovery', 'acknowledged', archived[0]), 'utf8')).run,
    initial.run,
  );
});

test('corrupt and unsafe recovery markers fail closed', (t) => {
  const { root, store, manager } = setup(t);
  manager().start(request());
  const [file] = readdirSync(path.join(root, 'recovery'));
  writeFileSync(path.join(root, 'recovery', file), '{}');
  assert.throws(() => store.read('test'), { message: 'INVALID_RECOVERY_STORE' });
  assert.throws(() => manager().start(request()), { message: 'INVALID_RECOVERY_STORE' });
});

test('failure launching a worker leaves the pre-launch marker intact', (t) => {
  const { store } = setup(t);
  const manager = createBotManager({
    recoveryStore: store,
    launch: () => {
      throw new Error('synthetic launch failure');
    },
  });
  assert.throws(() => manager.start(request()), { message: 'synthetic launch failure' });
  assert.ok(store.read('test'));
  assert.throws(() => manager.start(request()), { message: 'RECOVERY_REQUIRED' });
});

test('recovery worker has a hard lifecycle limit even if it never logs in', async (t) => {
  const { store } = setup(t);
  const run = '00000000-0000-4000-8000-000000000001';
  store.reserve('test', run);
  const signals = [];
  const worker = new Worker();
  worker.kill = (signal) => {
    signals.push(signal);
    return true;
  };
  const manager = createBotManager({
    recoveryStore: store,
    launch: () => worker,
    recoveryTimeoutMs: 10,
    stopTimeoutMs: 10,
  });
  manager.start(request('bot-recover'), { monitor: true });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL']);
  worker.emit('exit', 1);
  assert.equal(store.read('test').run, run);
});
