import test from 'node:test';
import assert from 'node:assert/strict';
import { createRemoteReplay } from '../../tools/headless-monitor/remote-replay.mjs';

test('retains copied ordered rekeyed frames and serves replay then live', () => {
  let time = 10;
  const replay = createRemoteReplay({ now: () => time++ });
  assert.equal(replay.receive({ type: 'begin', sequence: 0 }), true);
  assert.equal(replay.receive({ type: 'frame', sequence: 1, data: 'AQI=' }), true);
  const received = [];
  replay.subscribe((event) => received.push(event));
  assert.deepEqual([...received[0].bytes], [1, 2]);
  received[0].bytes[0] = 9;
  assert.equal(replay.receive({ type: 'frame', sequence: 2, data: 'Aw==' }), true);
  assert.deepEqual(
    replay.snapshot(10).map((bytes) => [...bytes]),
    [[1, 2]],
  );
  assert.deepEqual(replay.range(), {
    start: 10,
    end: 11,
    packets: 2,
    bytes: 3,
    maxPackets: 65536,
    maxBytes: 8388608,
  });
  assert.deepEqual([...received[1].bytes], [3]);
});

test('gaps, malformed encodings and disconnect invalidate all retained replay', () => {
  for (const bad of [
    { type: 'frame', sequence: 2, data: 'AQ==' },
    { type: 'frame', sequence: 1, data: 'AR==' },
    { type: 'frame', sequence: 1, data: '!' },
  ]) {
    const replay = createRemoteReplay();
    const events = [];
    replay.subscribe((event) => events.push(event));
    replay.receive({ type: 'begin', sequence: 0 });
    assert.equal(replay.receive(bad), false);
    assert.equal(replay.status(), 'unavailable');
    assert.deepEqual(events, [{ type: 'unavailable' }]);
    assert.equal(replay.range(), null);
    assert.equal(replay.receive({ type: 'frame', sequence: 1, data: 'AQ==' }), false);
  }
});
