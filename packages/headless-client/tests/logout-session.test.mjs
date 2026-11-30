import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openSession } from '../src/session/client-session.ts';

const inputs = {
  account: 'fixture',
  password: 'synthetic',
  deviceId: 1,
  checksums: new Uint8Array(40),
  clientSeed: new Uint8Array(8),
};
/** Creates a fake transport which can emit a closure after the logout request. */
function fake() {
  const replies = [new Uint8Array(9), new Uint8Array(8), Uint8Array.of(2), Uint8Array.of(0, 0)];
  return {
    writes: [],
    failure: null,
    closed: false,
    async readExactly() {
      return replies.shift();
    },
    async write(data) {
      this.writes.push([...data]);
    },
    close() {
      this.closed = true;
    },
    watchFailure(listener) {
      this.failure = listener;
    },
    startStreaming() {},
  };
}

test('reports a close observed after a logout request without claiming causality', async () => {
  const transport = fake();
  const opened = await openSession(transport, inputs, new AbortController().signal);
  const result = opened.session.requestLogout(new AbortController().signal);
  transport.failure('TRANSPORT_CLOSED');
  assert.deepEqual(await result, { status: 'closed' });
  assert.equal(transport.writes[2].length, 3);
  assert.deepEqual(transport.writes[2].slice(1), [9, 154]);
});

test('deadline reports unknown and closes the local transport', async () => {
  const transport = fake();
  const opened = await openSession(transport, inputs, new AbortController().signal);
  const controller = new AbortController();
  const result = opened.session.requestLogout(controller.signal);
  controller.abort();
  assert.deepEqual(await result, { status: 'unknown' });
  assert.equal(transport.closed, true);
});
