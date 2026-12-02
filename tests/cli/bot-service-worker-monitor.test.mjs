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

test('monitor backpressure does not throw into the game session', () => {
  const sent = [];
  const monitor = createWorkerMonitor({
    send(message) {
      sent.push(message);
      return false;
    },
    createMirror() {
      return {
        transport: {},
        subscribe() {
          throw new Error('must not subscribe');
        },
      };
    },
  });
  assert.doesNotThrow(() => monitor.wrapTransport({}, new Uint8Array(8)));
  assert.deepEqual(
    sent.map((item) => item.type),
    ['monitor-replay', 'monitor-unavailable'],
  );
});
