import assert from 'node:assert/strict';
import { Duplex } from 'node:stream';
import { test } from 'node:test';
import { SocketTransport } from '../src/session/socket-transport.ts';

/** Provides an in-memory stream without creating a real network connection. */
function socket() {
  const writes = [];
  const stream = new Duplex({
    read() {},
    write(chunk, _encoding, done) {
      writes.push([...chunk]);
      done();
    },
  });
  return { stream, writes };
}

test('preserves fragmented and buffered bytes through streaming handoff', async () => {
  const { stream, writes } = socket();
  const transport = new SocketTransport(stream);
  const signal = new AbortController().signal;
  const pending = transport.readExactly(3, signal);
  stream.push(Buffer.from([1]));
  stream.push(Buffer.from([2, 3, 4]));
  assert.deepEqual([...(await pending)], [1, 2, 3]);
  const events = [];
  transport.startStreaming((chunk) => events.push([...chunk]));
  stream.push(Buffer.from([5]));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, [[4], [5]]);
  await transport.write(Uint8Array.of(7), signal);
  assert.deepEqual(writes, [[7]]);
  transport.close();
});

test('aborted and concurrent reads do not silently consume bytes', async () => {
  const { stream } = socket();
  const transport = new SocketTransport(stream);
  const controller = new AbortController();
  const first = transport.readExactly(1, controller.signal);
  await assert.rejects(transport.readExactly(1, new AbortController().signal), /READ_CONFLICT/);
  controller.abort();
  await assert.rejects(first, /TRANSPORT_ABORTED/);
  stream.push(Buffer.from([9]));
  assert.deepEqual([...(await transport.readExactly(1, new AbortController().signal))], [9]);
  transport.close();
});

test('transport errors do not expose underlying error text', async () => {
  const { stream } = socket();
  const transport = new SocketTransport(stream);
  const pending = transport.readExactly(1, new AbortController().signal);
  stream.destroy(new Error('private transport detail'));
  await assert.rejects(pending, /^Error: TRANSPORT_FAILURE$/);
});
