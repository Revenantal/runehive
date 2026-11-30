import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loginSession } from '../src/session/login-session.ts';

const config = {
  account: 'fixture',
  password: 'synthetic',
  deviceId: 1,
  checksums: new Uint8Array(40),
  clientSeed: Uint8Array.of(0, 0, 0, 1, 0, 0, 0, 2),
};
/** Supplies a deterministic fake host transport. */
function fake(replies) {
  return {
    writes: [],
    closed: false,
    async write(data, signal) {
      if (signal.aborted) throw new Error('ABORTED');
      this.writes.push([...data]);
    },
    async readExactly(count, signal) {
      if (signal.aborted) throw new Error('ABORTED');
      const value = replies.shift();
      if (!value || value.length !== count) throw new Error('TRANSPORT_FAILURE');
      return value;
    },
    close() {
      this.closed = true;
    },
  };
}
const hello = () => new Uint8Array(9);
const seed = () => Uint8Array.of(0, 0, 0, 3, 0, 0, 0, 4);

test('accepts an ordinary player and supplies independent stream ciphers', async () => {
  const transport = fake([hello(), seed(), Uint8Array.of(2), Uint8Array.of(0, 0)]);
  const result = await loginSession(transport, config, new AbortController().signal);
  assert.equal(result.status, 'accepted');
  assert.notEqual(result.outgoing.nextInt, result.incoming.nextInt);
  assert.equal(transport.closed, false);
  assert.equal(transport.writes.length, 2);
});

test('rejection and elevated permission close the transport', async () => {
  const rejected = fake([Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0, 3)]);
  assert.deepEqual(await loginSession(rejected, config, new AbortController().signal), {
    status: 'rejected',
    code: 3,
  });
  assert.equal(rejected.closed, true);
  const elevated = fake([hello(), seed(), Uint8Array.of(2), Uint8Array.of(1, 0)]);
  assert.deepEqual(await loginSession(elevated, config, new AbortController().signal), {
    status: 'elevated-permission',
  });
  assert.equal(elevated.closed, true);
});

test('invalid credentials and cancellation never send bytes and close transport', async () => {
  const invalid = fake([]);
  await assert.rejects(
    loginSession(invalid, { ...config, password: '\n' }, new AbortController().signal),
    /INVALID_CREDENTIAL_FORMAT/,
  );
  assert.equal(invalid.writes.length, 0);
  assert.equal(invalid.closed, true);
  const cancelled = fake([]);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(loginSession(cancelled, config, controller.signal), /LOGIN_ABORTED/);
  assert.equal(cancelled.writes.length, 0);
  assert.equal(cancelled.closed, true);
});
