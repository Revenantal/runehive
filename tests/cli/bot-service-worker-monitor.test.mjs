import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkerMonitor } from '../../tools/bot-service/worker-monitor.mjs';

test('worker bridge forwards only rekeyed replay and delegates validated controls', async () => {
  const sent = [];
  let publish;
  let unsubscribed = false;
  const transport = {};
  const monitor = createWorkerMonitor({
    send(message, callback) {
      sent.push(message);
      callback(null);
      return true;
    },
    createMirror() {
      return {
        transport,
        subscribe(callback) {
          publish = callback;
          return () => {
            unsubscribed = true;
          };
        },
      };
    },
  });
  assert.equal(monitor.wrapTransport({}, new Uint8Array(8)), transport);
  publish({ type: 'frame', bytes: Uint8Array.of(1, 2) });
  monitor.connected();
  assert.deepEqual(
    sent.map((item) => item.type),
    ['monitor-replay', 'monitor-replay', 'monitor-connected'],
  );
  assert.deepEqual(sent[1].replay, { type: 'frame', data: 'AQI=', sequence: 1 });
  monitor.setControl(async (packets) => ({ status: 'sent', bytes: packets[0].payload.length }));
  assert.deepEqual(
    await monitor.command({ type: 'human', packets: [{ opcode: 1, payload: [2, 3] }] }),
    { status: 'sent', bytes: 2 },
  );
  await assert.rejects(
    monitor.command({ type: 'human', packets: [{ opcode: 1, payload: [300] }] }),
    { message: 'INVALID_MONITOR_COMMAND' },
  );
  await monitor.stop();
  assert.equal(unsubscribed, true);
  await assert.rejects(monitor.command({ type: 'human', packets: [] }), {
    message: 'MONITOR_UNAVAILABLE',
  });
});

test('a send that reports backpressure does not disable the monitor', () => {
  const sent = [];
  const monitor = createWorkerMonitor({
    send(message) {
      sent.push(message);
      return false;
    },
    createMirror() {
      return { transport: {}, subscribe: () => () => {} };
    },
  });
  assert.doesNotThrow(() => monitor.wrapTransport({}, new Uint8Array(8)));
  monitor.setStep('Waiting');
  assert.deepEqual(
    sent.map((item) => item.type),
    ['monitor-replay', 'monitor-update'],
  );
});

test('eventScript equip commands reach only a registered control and are validated', async () => {
  const calls = [];
  const monitor = createWorkerMonitor({
    send: (message, callback) => callback(null),
    createMirror: () => ({ transport: {}, subscribe: () => () => {} }),
  });
  await assert.rejects(
    monitor.command({ type: 'eventScript', action: 'equip', name: 'chat/a.mjs' }),
    {
      message: 'INVALID_MONITOR_COMMAND',
    },
  );
  monitor.setEventScriptControl(async (...args) => calls.push(args));
  await monitor.command({ type: 'eventScript', action: 'equip', name: 'chat/a.mjs' });
  await monitor.command({ type: 'eventScript', action: 'unequip', name: 'chat/a.mjs' });
  for (const bad of [
    { type: 'eventScript', action: 'delete', name: 'chat/a.mjs' },
    { type: 'eventScript', action: 'equip', name: 5 },
    { type: 'eventScript', action: 'equip', name: 'x'.repeat(101) },
  ])
    await assert.rejects(monitor.command(bad), { message: 'INVALID_MONITOR_COMMAND' });
  assert.deepEqual(calls, [
    ['equip', 'chat/a.mjs'],
    ['unequip', 'chat/a.mjs'],
  ]);
});

test('grant commands need a registered control and a bounded item and count', async () => {
  const calls = [];
  const sent = [];
  const monitor = createWorkerMonitor({
    send: (message, callback) => {
      sent.push(message);
      callback(null);
    },
    createMirror: () => ({ transport: {}, subscribe: () => () => {} }),
  });
  await assert.rejects(monitor.command({ type: 'grant', item: 'logs', count: 1 }), {
    message: 'INVALID_MONITOR_COMMAND',
  });
  monitor.setGrantControl(async (item, count) => {
    calls.push([item, count]);
    return { status: 'submitted' };
  });
  assert.deepEqual(await monitor.command({ type: 'grant', item: 'logs', count: 3 }), {
    status: 'submitted',
  });
  for (const bad of [
    { type: 'grant', item: 'Logs!', count: 1 },
    { type: 'grant', item: 'logs', count: 0 },
    { type: 'grant', item: 'logs', count: 1.5 },
    { type: 'grant', item: 'x'.repeat(81), count: 1 },
  ])
    await assert.rejects(monitor.command(bad), { message: 'INVALID_MONITOR_COMMAND' });
  monitor.markDevGrant();
  assert.deepEqual(calls, [['logs', 3]]);
  assert.equal(sent.at(-1).method, 'markDevGrant');
});
