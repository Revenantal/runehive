import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createBotManager } from '../../tools/bot-service/bot-manager.mjs';

class FakeWorker extends EventEmitter {
  send(message, callback) {
    this.request = message;
    callback(null);
  }
  kill(signal) {
    this.signal = signal;
    return true;
  }
}

const startRequest = (name) => ({ version: 1, command: 'bot-start', name, password: 'sample' });

test('manages independent runs and never includes credentials in status', async () => {
  const workers = [];
  let clock = 0;
  const manager = createBotManager({
    now: () => clock,
    launch: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  });
  assert.equal(manager.start(startRequest('Test')).state, 'starting');
  assert.throws(() => manager.start(startRequest('test')), { message: 'BOT_ALREADY_ACTIVE' });
  assert.throws(() => manager.start(startRequest('Adrian')), { message: 'LOGIN_RATE_LIMITED' });
  clock += 2000;
  manager.start(startRequest('Adrian'));
  workers[0].emit('message', { type: 'connected' });
  workers[1].emit('message', { type: 'connected' });
  assert.deepEqual(
    manager.list().map((bot) => bot.state),
    ['running', 'running'],
  );
  assert.equal(JSON.stringify(manager.list()).includes('sample'), false);
  const stopped = manager.stop('TEST');
  assert.equal(workers[0].signal, 'SIGTERM');
  workers[0].emit('message', { type: 'logout', status: 'closed' });
  workers[0].emit('exit', 0);
  assert.equal((await stopped).logout, 'closed');
  assert.equal(manager.list()[1].state, 'running');
});

test('monitor commands address only the active worker generation', async () => {
  const worker = new FakeWorker();
  const manager = createBotManager({ launch: () => worker });
  const bot = manager.start(startRequest('Test'), { monitor: true });
  const response = manager.monitorCommand('Test', bot.run, { type: 'script', action: 'stop' });
  const request = worker.request;
  assert.equal(request.type, 'monitor-command');
  worker.emit('message', { type: 'monitor-response', id: request.id, ok: true, status: 'done' });
  assert.deepEqual(await response, { status: 'done' });
  await assert.rejects(manager.monitorCommand('Test', '00000000-0000-4000-8000-000000000001', {}), {
    message: 'MONITOR_UNAVAILABLE',
  });
  manager.stopMonitoring('Test', bot.run);
  await assert.rejects(manager.monitorCommand('Test', bot.run, {}), {
    message: 'MONITOR_UNAVAILABLE',
  });
  worker.emit('exit', 0);
});

test('worker failure and forced termination preserve unknown logout', async () => {
  const workers = [];
  const manager = createBotManager({
    stopTimeoutMs: 5,
    launch: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  });
  manager.start(startRequest('Test'));
  const result = await manager.stop('Test');
  assert.equal(result.logout, 'unknown');
  assert.equal(result.state, 'stopping');
  assert.equal(workers[0].signal, 'SIGKILL');
  workers[0].emit('exit', 1);
  assert.equal(manager.list()[0].state, 'stopped');
});

test('a worker crash leaves a pending monitor command unknown and reports exit once', async () => {
  const worker = new FakeWorker();
  const seen = [];
  const manager = createBotManager({
    launch: () => worker,
    onMonitorMessage: (bot, message) => seen.push([bot.name, message.type]),
  });
  const bot = manager.start(startRequest('Test'), { monitor: true });
  const pending = manager.monitorCommand('Test', bot.run, { type: 'script', action: 'stop' });
  worker.emit('exit', 1);
  await assert.rejects(pending, { message: 'MONITOR_COMMAND_UNKNOWN' });
  assert.deepEqual(seen, [['Test', 'worker-exit']]);
  await assert.rejects(manager.monitorCommand('Test', bot.run, {}), {
    message: 'MONITOR_UNAVAILABLE',
  });
});

test('late or forged monitor responses cannot resolve another command', async () => {
  const worker = new FakeWorker();
  const manager = createBotManager({ launch: () => worker });
  const bot = manager.start(startRequest('Test'), { monitor: true });
  const pending = manager.monitorCommand('Test', bot.run, { type: 'script', action: 'stop' });
  const real = worker.request.id;
  worker.emit('message', {
    type: 'monitor-response',
    id: '00000000-0000-4000-8000-000000000000',
    ok: true,
  });
  worker.emit('message', { type: 'monitor-response', id: real, ok: false });
  await assert.rejects(pending, { message: 'MONITOR_COMMAND_FAILED' });
  worker.emit('message', { type: 'monitor-response', id: real, ok: true });
  worker.emit('exit', 0);
});

test('dev credentials go only to monitored workers, over the private start message', () => {
  const sent = [];
  const make = () => {
    const worker = new FakeWorker();
    const send = worker.send.bind(worker);
    worker.send = (message, callback) => {
      sent.push(message);
      send(message, callback);
    };
    return worker;
  };
  const manager = createBotManager({
    launch: make,
    devCredentials: { account: 'staff', password: 'sample' },
  });
  manager.start(startRequest('Test'), { monitor: true });
  assert.deepEqual(sent[0].dev, { account: 'staff', password: 'sample' });
  const other = createBotManager({
    launch: make,
    devCredentials: { account: 'staff', password: 'x' },
  });
  other.start(startRequest('Adrian'), { monitor: false });
  assert.equal(sent[1].dev, null, 'an unmonitored worker never receives them');
  assert.equal(
    JSON.stringify(manager.list()).includes('sample'),
    false,
    'listings never include credentials',
  );
});

test('refuses a fresh worker after an observed session ends without confirmed logout', () => {
  const workers = [];
  let now = 0;
  const manager = createBotManager({
    now: () => now,
    launch: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  });
  manager.start(startRequest('Test'));
  workers[0].emit('message', { type: 'connected' });
  workers[0].emit('exit', 1);
  now += 3000;
  assert.throws(() => manager.start(startRequest('test')), { message: 'RECOVERY_REQUIRED' });
  assert.equal(workers.length, 1, 'a blocked restart never launches another worker');
  manager.start(startRequest('Adrian'));
  assert.equal(workers.length, 2, 'other accounts remain independent');
});

test('a late connected notification while stopping still preserves the recovery barrier', async () => {
  const worker = new FakeWorker();
  let now = 0;
  const manager = createBotManager({ launch: () => worker, now: () => now });
  manager.start(startRequest('Test'));
  const stopping = manager.stop('Test');
  worker.emit('message', { type: 'connected' });
  worker.emit('exit', 1);
  assert.equal((await stopping).logout, 'unknown');
  now += 3000;
  assert.throws(() => manager.start(startRequest('Test')), { message: 'RECOVERY_REQUIRED' });
});
