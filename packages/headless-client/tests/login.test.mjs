import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeLogin, loginRoute } from '../src/protocol/login.ts';

const inputs = {
  account: 'fixture',
  password: 'fixture-pass',
  deviceId: 123,
  checksums: new Uint8Array(40),
  clientSeed: Uint8Array.of(0, 0, 0, 1, 0, 0, 0, 2),
  serverSeed: Uint8Array.of(0, 0, 0, 3, 0, 0, 0, 4),
};

test('encodes a bounded login payload with stable session seeds', () => {
  const result = encodeLogin(inputs);
  assert.equal(result.packet[0], 16);
  assert.equal(result.packet[1], result.packet.length - 2);
  assert.deepEqual(result.seeds, [1, 2, 3, 4]);
  assert.equal(result.packet.includes(Buffer.from(inputs.password)), false);
  assert.ok(loginRoute(inputs.account) >= 0 && loginRoute(inputs.account) <= 31);
});

test('rejects malformed inputs without exposing supplied credentials', () => {
  for (const change of [
    { account: 'bad\nname' },
    { password: 'bad\npassword' },
    { deviceId: -1 },
    { checksums: new Uint8Array(39) },
    { clientSeed: new Uint8Array(7) },
  ]) {
    assert.throws(
      () => encodeLogin({ ...inputs, ...change }),
      (error) => {
        assert.doesNotMatch(error.message, /fixture|password/);
        return true;
      },
    );
  }
});
