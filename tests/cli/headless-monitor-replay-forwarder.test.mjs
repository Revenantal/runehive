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

test('IPC backpressure invalidates the monitor without affecting the mirror', () => {
  let subscriber;
  let removed = false;
  let invalidated = 0;
  const messages = [];
  const forwarder = startReplayForwarder({
    mirror: {
      subscribe(callback) {
        subscriber = callback;
        return () => {
          removed = true;
        };
      },
    },
    send(message, callback) {
      messages.push(message);
      if (message.type === 'begin') {
        callback(null);
        return true;
      }
      return false;
    },
    onUnavailable() {
      invalidated++;
    },
  });
  subscriber({ type: 'frame', bytes: Uint8Array.of(42) });
  subscriber({ type: 'frame', bytes: Uint8Array.of(43) });
  assert.equal(messages.length, 2);
  assert.equal(invalidated, 1);
  assert.equal(removed, true);
  forwarder.close();
});
