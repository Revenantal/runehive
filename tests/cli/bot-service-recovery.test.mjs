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
  assert.equal(workers[1].message.dev, false);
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

const walkId = '00000000-0000-4000-8000-000000000010';
const requestId = '00000000-0000-4000-8000-000000000011';
const tile = { x: 3200, z: 3201, level: 0 };

test('walk intent is durable before acknowledgement and survives a worker crash', (t) => {
  const { store, workers, manager } = setup(t);
  const host = manager();
  const run = host.start(request()).run;
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  worker.emit('message', {
    type: 'recovery-walk',
    operation: 'begin',
    requestId,
    actionId: walkId,
    target: tile,
  });
  assert.equal(worker.message.ok, true);
  assert.deepEqual(store.read('test').pending, [{ id: walkId, kind: 'walk', target: tile }]);
  worker.emit('exit', 1);
  assert.equal(store.read('test').run, run);
  assert.equal(store.read('test').pending.length, 1);
  assert.throws(() => manager().start(request()), { message: 'RECOVERY_REQUIRED' });
});

test('only settled walk outcomes permit closed logout to archive evidence', (t) => {
  const { root, store, workers, manager } = setup(t);
  const host = manager();
  const run = host.start(request()).run;
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  worker.emit('message', {
    type: 'recovery-walk',
    operation: 'begin',
    requestId,
    actionId: walkId,
    target: tile,
  });
  worker.emit('message', {
    type: 'recovery-walk',
    operation: 'finish',
    requestId,
    actionId: walkId,
    outcome: { status: 'completed', reason: 'arrival-observed', requestSent: true },
  });
  assert.equal(worker.message.ok, true);
  assert.equal(store.read('test').pending.length, 0);
  worker.emit('message', { type: 'logout', status: 'closed' });
  worker.emit('exit', 0);
  assert.equal(store.read('test'), null);
  const [archive] = readdirSync(path.join(root, 'recovery', 'completed'));
  const evidence = JSON.parse(
    readFileSync(path.join(root, 'recovery', 'completed', archive), 'utf8'),
  );
  assert.equal(evidence.run, run);
  assert.deepEqual(evidence.recent[0].result, {
    status: 'completed',
    reason: 'arrival-observed',
    requestSent: true,
  });
});

test('unknown or inconsistent walk outcomes retain the intent despite closed logout', (t) => {
  const { store, workers, manager } = setup(t);
  const host = manager();
  host.start(request());
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  worker.emit('message', {
    type: 'recovery-walk',
    operation: 'begin',
    requestId,
    actionId: walkId,
    target: tile,
  });
  worker.emit('message', {
    type: 'recovery-walk',
    operation: 'finish',
    requestId,
    actionId: walkId,
    outcome: { status: 'completed', reason: 'arrival-observed', requestSent: false },
  });
  assert.equal(store.read('test').pending.length, 1);
  worker.emit('message', { type: 'logout', status: 'closed' });
  worker.emit('exit', 0);
  assert.equal(store.read('test').pending.length, 1);
});

test('legacy version-one markers remain valid and conservative', (t) => {
  const { root, store, manager } = setup(t);
  const run = manager().start(request()).run;
  const [file] = readdirSync(path.join(root, 'recovery'));
  writeFileSync(
    path.join(root, 'recovery', file),
    JSON.stringify({ schemaVersion: 1, name: 'test', run }),
  );
  assert.equal(store.read('test').schemaVersion, 1);
  assert.throws(() => store.beginWalk('test', run, walkId, tile), { message: 'RECOVERY_CHANGED' });
});

test('fresh recovery position records matching evidence without resolving the walk', (t) => {
  const { store, workers, manager, advance } = setup(t);
  const host = manager();
  host.start(request());
  workers[0].emit('message', { type: 'connected' });
  workers[0].emit('message', {
    type: 'recovery-walk',
    operation: 'begin',
    requestId,
    actionId: walkId,
    target: tile,
  });
  workers[0].emit('exit', 1);
  advance();
  const recovery = host.start(request('bot-recover'), { monitor: true });
  workers[1].emit('message', { type: 'connected' });
  workers[1].emit('message', { type: 'recovery-position', tile: { ...tile, x: tile.x + 1 } });
  assert.equal(store.read('test').observations.length, 0);
  workers[1].emit('message', { type: 'recovery-position', tile });
  workers[1].emit('message', { type: 'recovery-position', tile });
  const evidence = store.read('test');
  assert.equal(evidence.pending.length, 1);
  assert.deepEqual(evidence.observations, [
    { actionId: walkId, observationRun: recovery.run, kind: 'destination-observed', tile },
  ]);
  workers[1].emit('message', { type: 'logout', status: 'closed' });
  workers[1].emit('exit', 0);
  assert.equal(store.read('test').pending.length, 1);
});

test('chat records only sent metadata, never message content or delivery claims', (t) => {
  const { root, store, workers, manager } = setup(t);
  const host = manager();
  const run = host.start(request()).run;
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  worker.emit('message', {
    type: 'recovery-chat',
    operation: 'begin',
    requestId,
    actionId: walkId,
    text: 'private chat must never be persisted',
  });
  assert.equal(worker.message.ok, true);
  assert.deepEqual(store.read('test').pending, [{ id: walkId, kind: 'say' }]);
  worker.emit('message', {
    type: 'recovery-chat',
    operation: 'finish',
    requestId,
    actionId: walkId,
    outcome: { status: 'sent', reason: 'written', requestSent: true },
  });
  assert.equal(worker.message.settled, true);
  assert.deepEqual(store.read('test').recent[0].result, {
    status: 'sent',
    reason: 'written',
    requestSent: true,
  });
  worker.emit('message', { type: 'logout', status: 'closed' });
  worker.emit('exit', 0);
  assert.equal(store.read('test'), null);
  const [file] = readdirSync(path.join(root, 'recovery', 'completed'));
  const archived = readFileSync(path.join(root, 'recovery', 'completed', file), 'utf8');
  assert.equal(archived.includes('private chat'), false);
  assert.equal(JSON.parse(archived).run, run);
  assert.equal(archived.includes('delivered'), false);
});

test('uncertain chat write remains pending and blocks new tracked actions', (t) => {
  const { store, workers, manager } = setup(t);
  const host = manager();
  const run = host.start(request()).run;
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  worker.emit('message', {
    type: 'recovery-chat',
    operation: 'begin',
    requestId,
    actionId: walkId,
  });
  worker.emit('message', {
    type: 'recovery-chat',
    operation: 'finish',
    requestId,
    actionId: walkId,
    outcome: { status: 'unknown', reason: 'write-failed', requestSent: true },
  });
  assert.equal(worker.message.settled, false);
  assert.equal(store.read('test').pending[0].kind, 'say');
  assert.throws(() => store.beginWalk('test', run, '00000000-0000-4000-8000-000000000012', tile), {
    message: 'ACTION_RECOVERY_REQUIRED',
  });
  worker.emit('message', { type: 'logout', status: 'closed' });
  worker.emit('exit', 0);
  assert.ok(store.read('test'));
});

test('chat refusals known to be unsent settle without claiming delivery', (t) => {
  const { store, workers, manager } = setup(t);
  const host = manager();
  host.start(request());
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  worker.emit('message', {
    type: 'recovery-chat',
    operation: 'begin',
    requestId,
    actionId: walkId,
  });
  worker.emit('message', {
    type: 'recovery-chat',
    operation: 'finish',
    requestId,
    actionId: walkId,
    outcome: { status: 'unknown', reason: 'rate-limited', requestSent: false },
  });
  assert.deepEqual(store.read('test').recent[0].result, {
    status: 'not-sent',
    reason: 'rate-limited',
    requestSent: false,
  });
  worker.emit('message', { type: 'logout', status: 'closed' });
  worker.emit('exit', 0);
  assert.equal(store.read('test'), null);
});

test('version-two walking markers remain readable without inferring chat details', (t) => {
  const { root, store, manager } = setup(t);
  const run = manager().start(request()).run;
  const [file] = readdirSync(path.join(root, 'recovery'));
  const pathname = path.join(root, 'recovery', file);
  const marker = JSON.parse(readFileSync(pathname, 'utf8'));
  marker.schemaVersion = 2;
  writeFileSync(pathname, JSON.stringify(marker));
  assert.equal(store.read('test').schemaVersion, 2);
  assert.throws(() => store.beginChat('test', run, walkId), { message: 'RECOVERY_CHANGED' });
});

test('version-two records preserve and finish their original walk evidence', (t) => {
  const { root, store, manager } = setup(t);
  const run = manager().start(request()).run;
  const [file] = readdirSync(path.join(root, 'recovery'));
  const pathname = path.join(root, 'recovery', file);
  const marker = JSON.parse(readFileSync(pathname, 'utf8'));
  marker.schemaVersion = 2;
  writeFileSync(pathname, JSON.stringify(marker));
  store.beginWalk('test', run, walkId, tile);
  assert.equal(
    store.finishWalk('test', run, walkId, {
      status: 'completed',
      reason: 'arrival-observed',
      requestSent: true,
    }),
    true,
  );
  const result = store.read('test');
  assert.equal(result.schemaVersion, 2);
  assert.equal(result.recent[0].kind, 'walk');
});

test('interactions persist only a category and settle on recognized evidence', (t) => {
  const { store, workers, manager } = setup(t);
  const host = manager();
  const run = host.start(request()).run;
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  worker.emit('message', {
    type: 'recovery-interaction',
    operation: 'begin',
    requestId,
    actionId: walkId,
    category: 'npc',
    target: { index: 7, name: 'must not persist' },
  });
  assert.equal(worker.message.ok, true);
  assert.deepEqual(store.read('test').pending, [{ id: walkId, kind: 'interact', category: 'npc' }]);
  worker.emit('message', {
    type: 'recovery-interaction',
    operation: 'finish',
    requestId,
    actionId: walkId,
    outcome: { status: 'unknown', reason: 'request-outcome-unknown', requestSent: true },
  });
  assert.equal(worker.message.settled, false, 'a sent but unknown interaction stays pending');
  assert.throws(() => store.beginWalk('test', run, '00000000-0000-4000-8000-000000000012', tile), {
    message: 'ACTION_RECOVERY_REQUIRED',
  });
  worker.emit('message', {
    type: 'recovery-interaction',
    operation: 'finish',
    requestId,
    actionId: walkId,
    outcome: { status: 'completed', reason: 'outcome-observed', requestSent: true },
  });
  assert.equal(worker.message.settled, true);
  assert.deepEqual(store.read('test').recent[0].result, {
    status: 'observed',
    reason: 'outcome-observed',
    requestSent: true,
  });
  assert.equal(JSON.stringify(store.read('test')).includes('must not persist'), false);
  worker.emit('message', { type: 'logout', status: 'closed' });
  worker.emit('exit', 0);
});

test('a sent interaction with an aborted observation survives worker replacement as unknown', (t) => {
  const { store, workers, manager, advance } = setup(t);
  const host = manager();
  const run = host.start(request()).run;
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  store.beginInteraction('test', run, walkId, 'location');
  assert.equal(
    store.finishInteraction('test', run, walkId, {
      status: 'unknown',
      reason: 'deadline-or-cancellation',
      requestSent: true,
    }),
    false,
  );
  worker.emit('message', { type: 'logout', status: 'closed' });
  worker.emit('exit', 0);
  advance();
  assert.deepEqual(store.read('test').pending, [
    { id: walkId, kind: 'interact', category: 'location' },
  ]);
  assert.throws(() => manager().start(request()), { message: 'RECOVERY_REQUIRED' });
});

test('uncertain composite continuation preserves its durable location marker', (t) => {
  const { store, workers, manager, advance } = setup(t);
  const run = manager().start(request()).run;
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  store.beginInteraction('test', run, walkId, 'location-level-up');
  assert.equal(
    store.finishInteraction('test', run, walkId, {
      status: 'unknown',
      reason: 'level-up-continuation-unknown',
      requestSent: true,
    }),
    false,
  );
  worker.emit('message', { type: 'logout', status: 'closed' });
  worker.emit('exit', 0);
  advance();
  assert.deepEqual(store.read('test').pending, [
    { id: walkId, kind: 'interact', category: 'location-level-up' },
  ]);
  assert.throws(() => manager().start(request()), { message: 'RECOVERY_REQUIRED' });
});

test('interaction refusals proven unsent settle and invalid categories are rejected', (t) => {
  const { store, workers, manager } = setup(t);
  manager().start(request());
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  worker.emit('message', {
    type: 'recovery-interaction',
    operation: 'begin',
    requestId,
    actionId: walkId,
    category: 'teleport',
  });
  assert.equal(worker.message.ok, false);
  worker.emit('message', {
    type: 'recovery-interaction',
    operation: 'begin',
    requestId,
    actionId: '00000000-0000-4000-8000-000000000013',
    category: 'dialogue',
  });
  worker.emit('message', {
    type: 'recovery-interaction',
    operation: 'finish',
    requestId,
    actionId: '00000000-0000-4000-8000-000000000013',
    outcome: { status: 'unknown', reason: 'option-unavailable', requestSent: false },
  });
  assert.deepEqual(store.read('test').recent[0].result, {
    status: 'not-sent',
    reason: 'option-unavailable',
    requestSent: false,
  });
  worker.emit('message', { type: 'logout', status: 'closed' });
  worker.emit('exit', 0);
});

test('a server refusal settles an interaction without claiming it succeeded', (t) => {
  const { store, workers, manager } = setup(t);
  manager().start(request());
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  worker.emit('message', {
    type: 'recovery-interaction',
    operation: 'begin',
    requestId,
    actionId: walkId,
    category: 'ground-item',
  });
  worker.emit('message', {
    type: 'recovery-interaction',
    operation: 'finish',
    requestId,
    actionId: walkId,
    outcome: { status: 'unknown', reason: 'cannot-reach-reported', requestSent: true },
  });
  assert.equal(worker.message.settled, true);
  assert.deepEqual(store.read('test').recent[0].result, {
    status: 'server-refused',
    reason: 'cannot-reach-reported',
    requestSent: true,
  });
  worker.emit('message', { type: 'logout', status: 'closed' });
  worker.emit('exit', 0);
  assert.equal(store.read('test'), null);
});

test('interrupted walks stay pending until a later request supersedes them', (t) => {
  const { store, workers, manager } = setup(t);
  const host = manager();
  host.start(request());
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  const send = (operation, actionId, extra = {}) =>
    worker.emit('message', {
      type: 'recovery-walk',
      operation,
      requestId: '11111111-1111-4111-8111-111111111111',
      actionId,
      ...extra,
    });
  const second = '22222222-2222-4222-8222-222222222222';
  const third = '33333333-3333-4333-8333-333333333333';
  const fourth = '44444444-4444-4444-8444-444444444444';
  send('begin', walkId, { target: tile });
  send('begin', second, { target: tile });
  assert.equal(worker.message.ok, false, 'an uninterrupted pending walk still blocks a new one');
  send('interrupt', walkId);
  assert.equal(worker.message.ok, true);
  assert.equal(store.read('test').pending[0].interrupted, true);
  send('begin', second, { target: tile });
  assert.equal(worker.message.ok, true);
  assert.equal(store.read('test').pending.length, 2);
  send('interrupt', second);
  assert.deepEqual(
    store.read('test').pending.map((item) => item.id),
    [second],
    'a later sent request supersedes the earlier interrupted walk',
  );
  assert.equal(store.read('test').recent.at(-1).result.reason, 'later-walk-request-sent');
  // A later request that was never sent leaves the interrupted walk unresolved.
  send('begin', third, { target: tile });
  send('finish', third, {
    outcome: { status: 'unknown', reason: 'no-route-in-scene', requestSent: false },
  });
  assert.deepEqual(
    store.read('test').pending.map((item) => item.id),
    [second],
  );
  send('begin', fourth, { target: tile });
  send('finish', fourth, {
    outcome: { status: 'completed', reason: 'arrival-observed', requestSent: true },
  });
  const marker = store.read('test');
  assert.deepEqual(marker.pending, []);
  assert.deepEqual(
    marker.recent.map((item) => item.result.status),
    ['superseded', 'not-sent', 'superseded', 'completed'],
  );
});

test('an interrupted walk does not block chat or an interaction, and an observed one supersedes it', (t) => {
  const { store, workers, manager } = setup(t);
  manager().start(request());
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  const requestId = '11111111-1111-4111-8111-111111111111';
  const interactionId = '55555555-5555-4555-8555-555555555555';
  const send = (type, operation, actionId, extra = {}) =>
    worker.emit('message', { type, operation, requestId, actionId, ...extra });
  send('recovery-walk', 'begin', walkId, { target: tile });
  send('recovery-walk', 'interrupt', walkId);
  // Chat has no movement of its own, so it may follow an interrupted walk.
  send('recovery-chat', 'begin', '44444444-4444-4444-8444-444444444444');
  assert.equal(worker.message.ok, true);
  send('recovery-chat', 'finish', '44444444-4444-4444-8444-444444444444', {
    outcome: { status: 'sent', reason: 'written', requestSent: true },
  });
  assert.equal(store.read('test').pending.length, 1, 'chat does not supersede the walk');
  // A request that was never sent leaves the interrupted walk unresolved.
  send('recovery-interaction', 'begin', interactionId, { category: 'location' });
  assert.equal(worker.message.ok, true);
  send('recovery-interaction', 'finish', interactionId, {
    outcome: { status: 'unknown', reason: 'no-route-in-scene', requestSent: false },
  });
  assert.deepEqual(
    store.read('test').pending.map((item) => item.id),
    [walkId],
  );
  // An observed interaction's own request governed movement, so it supersedes the walk.
  const observedId = '66666666-6666-4666-8666-666666666666';
  send('recovery-interaction', 'begin', observedId, { category: 'location' });
  send('recovery-interaction', 'finish', observedId, {
    outcome: { status: 'completed', reason: 'outcome-observed', requestSent: true },
  });
  const marker = store.read('test');
  assert.deepEqual(marker.pending, []);
  assert.ok(
    marker.recent.some((item) => item.result.reason === 'later-interaction-observed'),
    'the interrupted walk is recorded as superseded by the interaction',
  );
});

test('only an interaction that carries a route supersedes an interrupted walk', (t) => {
  const { store, workers, manager } = setup(t);
  manager().start(request());
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  const requestId = '11111111-1111-4111-8111-111111111111';
  const send = (type, operation, actionId, extra = {}) =>
    worker.emit('message', { type, operation, requestId, actionId, ...extra });
  send('recovery-walk', 'begin', walkId, { target: tile });
  send('recovery-walk', 'interrupt', walkId);
  const eat = '77777777-7777-4777-8777-777777777777';
  send('recovery-interaction', 'begin', eat, { category: 'inventory' });
  send('recovery-interaction', 'finish', eat, {
    outcome: { status: 'completed', reason: 'outcome-observed', requestSent: true },
  });
  assert.deepEqual(
    store.read('test').pending.map((item) => item.id),
    [walkId],
    'an observed eat or deposit sends no route, so it leaves the walk as recorded',
  );
  const chop = '88888888-8888-4888-8888-888888888888';
  send('recovery-interaction', 'begin', chop, { category: 'location' });
  send('recovery-interaction', 'finish', chop, {
    outcome: { status: 'unknown', reason: 'death-observed', requestSent: true },
  });
  assert.deepEqual(
    store.read('test').pending.map((item) => item.id),
    [walkId, chop],
    'a sent unconfirmed interaction stays pending beside the interrupted walk',
  );
  worker.emit('message', { type: 'logout', status: 'closed' });
  worker.emit('exit', 0);
  assert.ok(store.read('test'), 'the marker is kept for review');
});

test('a sent but unconfirmed interaction still blocks the next action', (t) => {
  const { store, workers, manager } = setup(t);
  manager().start(request());
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  const requestId = '11111111-1111-4111-8111-111111111111';
  const send = (type, operation, actionId, extra = {}) =>
    worker.emit('message', { type, operation, requestId, actionId, ...extra });
  send('recovery-interaction', 'begin', walkId, { category: 'location' });
  send('recovery-interaction', 'finish', walkId, {
    outcome: { status: 'unknown', reason: 'death-observed', requestSent: true },
  });
  send('recovery-chat', 'begin', '44444444-4444-4444-8444-444444444444');
  assert.equal(worker.message.ok, false);
  assert.equal(store.read('test').pending.length, 1);
});

test('a clean logout archives interrupted walks but never an unconfirmed interaction', (t) => {
  const { store, workers, manager } = setup(t);
  manager().start(request());
  const worker = workers[0];
  worker.emit('message', { type: 'connected' });
  const requestId = '11111111-1111-4111-8111-111111111111';
  worker.emit('message', {
    type: 'recovery-walk',
    operation: 'begin',
    requestId,
    actionId: walkId,
    target: tile,
  });
  worker.emit('message', {
    type: 'recovery-walk',
    operation: 'interrupt',
    requestId,
    actionId: walkId,
  });
  worker.emit('message', { type: 'logout', status: 'closed' });
  worker.emit('exit', 0);
  assert.equal(store.read('test'), null, 'only an interrupted walk remained, so it was archived');
});
