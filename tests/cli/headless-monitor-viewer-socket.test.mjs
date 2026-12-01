import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMirrorSocket } from '../../tools/headless-monitor/mirror-socket.mjs';

const tick = () => new Promise((resolve) => queueMicrotask(resolve));
test('synthetic handshake precedes ordered replay and discards all post-login writes', async () => {
  const viewer = createMirrorSocket();
  assert.equal(viewer.push(Uint8Array.of(9, 8)), true);
  const socket = new viewer.WebSocket('ws://no-real-socket', 'binary');
  let opens = 0;
  const messages = [];
  socket.addEventListener('open', () => opens++);
  socket.onmessage = (event) => messages.push([...new Uint8Array(event.data)]);
  await tick();
  assert.equal(opens, 1);
  socket.send(Uint8Array.of(14, 3));
  await tick();
  assert.deepEqual(messages, [[...new Uint8Array(17)]]);
  socket.send(Uint8Array.of(16, 1));
  viewer.push(Uint8Array.of(7, 6));
  await tick();
  assert.deepEqual(messages, [[...new Uint8Array(17)], [2, 0, 0], [9, 8], [7, 6]]);
  socket.send(Uint8Array.of(123, 45, 67));
  viewer.push(Uint8Array.of(5));
  assert.deepEqual(messages.at(-1), [5]);
  assert.equal(messages.length, 5);
  socket.close();
  assert.equal(viewer.push(Uint8Array.of(1)), false);
});

test('invalid handshakes and oversized replays fail closed', async () => {
  const bad = createMirrorSocket();
  const socket = new bad.WebSocket('ws://unused', 'binary');
  await tick();
  socket.send(Uint8Array.of(15));
  assert.equal(socket.readyState, bad.WebSocket.CLOSED);
  const limited = createMirrorSocket({ maximumBytes: 2 });
  assert.equal(limited.push(Uint8Array.of(1, 2)), true);
  assert.equal(limited.push(Uint8Array.of(3)), false);
  assert.throws(() => new limited.WebSocket('ws://unused', 'binary'), /MIRROR_SOCKET_UNAVAILABLE/);
  assert.throws(() => createMirrorSocket({ maximumBytes: 0 }), /INVALID_MIRROR_LIMIT/);
});

test('only one viewer socket can exist and stopped viewers cannot reconnect', async () => {
  const viewer = createMirrorSocket();
  const socket = new viewer.WebSocket('ws://unused', 'binary');
  assert.throws(() => new viewer.WebSocket('ws://unused', 'binary'), /MIRROR_SOCKET_UNAVAILABLE/);
  await tick();
  viewer.stop();
  assert.equal(socket.readyState, viewer.WebSocket.CLOSED);
  assert.throws(() => new viewer.WebSocket('ws://unused', 'binary'), /MIRROR_SOCKET_UNAVAILABLE/);
});

test('post-login client bytes reach onSend in order only when the owner asks for them', async () => {
  const sent = [];
  const viewer = createMirrorSocket({ onSend: (bytes) => sent.push([...bytes]) });
  const socket = new viewer.WebSocket('ws://unused', 'binary');
  await tick();
  socket.send(Uint8Array.of(14, 3));
  await tick();
  socket.send(Uint8Array.of(16, 1, 2));
  await tick();
  assert.deepEqual(sent, []);
  socket.send(Uint8Array.of(1, 2, 3));
  socket.send(Uint8Array.of(4));
  assert.deepEqual(sent, [[1, 2, 3], [4]]);
  sent[0][0] = 99;
  socket.send(Uint8Array.of(5));
  assert.deepEqual(sent.at(-1), [5]);
});
