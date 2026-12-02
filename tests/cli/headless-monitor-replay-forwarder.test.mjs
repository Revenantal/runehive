import test from 'node:test';
import assert from 'node:assert/strict';
import { startReplayForwarder } from '../../tools/headless-monitor/replay-forwarder.mjs';
import { createRemoteReplay } from '../../tools/headless-monitor/remote-replay.mjs';

test('forwards rekeyed frames in order and preserves copied replay', () => {
  let subscriber;
  let removed = false;
  const mirror = {
    subscribe(callback) {
      subscriber = callback;
      return () => {
        removed = true;
      };
    },
  };
  const replay = createRemoteReplay({ now: () => 10 });
  const forwarder = startReplayForwarder({
    mirror,
    send(message, callback) {
      replay.receive(message);
      callback(null);
      return true;
    },
    onUnavailable() {
      replay.invalidate();
    },
  });
  subscriber({ type: 'frame', bytes: Uint8Array.of(1, 2) });
  assert.deepEqual(
    replay.snapshot(10).map((bytes) => [...bytes]),
    [[1, 2]],
  );
  forwarder.close();
  assert.equal(removed, true);
});

test('a login burst is queued and delivered in order as IPC drains', () => {
  let subscriber;
  let invalidated = 0;
  const callbacks = [];
  const sent = [];
  startReplayForwarder({
    mirror: {
      subscribe(callback) {
        subscriber = callback;
        return () => {};
      },
    },
    send(message, callback) {
      sent.push(message);
      callbacks.push(callback);
      return false;
    },
    onUnavailable() {
      invalidated++;
    },
  });
  for (let index = 0; index < 200; index++)
    subscriber({ type: 'frame', bytes: Uint8Array.of(index) });
  assert.equal(sent.length, 64);
  assert.equal(invalidated, 0);
  while (callbacks.length > 0) callbacks.shift()(null);
  assert.equal(sent.length, 201);
  assert.deepEqual(
    sent.map((message) => message.sequence),
    sent.map((_, index) => index),
  );
  assert.equal(invalidated, 0);
});

test('an unbounded backlog or IPC error invalidates the monitor only', () => {
  let subscriber;
  let removed = false;
  let invalidated = 0;
  startReplayForwarder({
    mirror: {
      subscribe(callback) {
        subscriber = callback;
        return () => {
          removed = true;
        };
      },
    },
    send() {
      return false;
    },
    onUnavailable() {
      invalidated++;
    },
  });
  const frame = new Uint8Array(65000);
  for (let index = 0; index < 200; index++) subscriber({ type: 'frame', bytes: frame });
  assert.equal(invalidated, 1);
  assert.equal(removed, true);
});
