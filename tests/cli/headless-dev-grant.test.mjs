import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendDevGrant } from '../../tools/headless-client/dev-grant.mjs';

/** Creates a synthetic staff login transport without credentials or a server. */
function fixture(level = 2) {
  const writes = [];
  const reads = [new Uint8Array(9), new Uint8Array(8), Uint8Array.of(2), Uint8Array.of(level, 0)];
  let closed = false;
  const transport = {
    async write(bytes) {
      writes.push(Buffer.from(bytes));
    },
    async readExactly() {
      return reads.shift();
    },
    close() {
      closed = true;
    },
  };
  const options = {
    host: 'localhost',
    account: 'staff',
    password: 'synthetic',
    target: 'test',
    item: 'bronze_axe',
    count: 1,
    checksums: new Uint8Array(40),
    signal: new AbortController().signal,
    connect: () => ({}),
    makeTransport: () => transport,
    random: (length) => Buffer.alloc(length),
  };
  return { options, writes, closed: () => closed };
}

test('staff grant sends a single bounded command and closes its separate transport', async () => {
  const f = fixture();
  assert.deepEqual(await sendDevGrant(f.options), { status: 'submitted' });
  assert.equal(f.writes.length, 4);
  assert.equal(f.writes[2].subarray(2).toString('ascii'), 'giveother test bronze_axe 1\n');
  assert.equal(f.writes[2][1], f.writes[2].length - 2);
  assert.equal(f.closed(), true);
});

test('non-staff login never sends a grant', async () => {
  const f = fixture(0);
  assert.deepEqual(await sendDevGrant(f.options), { status: 'unknown', stage: 'permissions' });
  assert.equal(f.writes.length, 2);
  assert.equal(f.closed(), true);
});

test('invalid command arguments are rejected before connecting', async () => {
  const f = fixture();
  await assert.rejects(sendDevGrant({ ...f.options, item: 'axe\nother' }), /INVALID_DEV_GRANT/);
  assert.equal(f.writes.length, 0);
});

test('launcher requires the explicit dev-grants flag', async () => {
  const { parseBotArguments } = await import('../../tools/headless-client/bot-arguments.mjs');
  assert.equal(parseBotArguments(['--idle']).devGrants, false);
  assert.equal(parseBotArguments(['--idle', '--dev-grants']).devGrants, true);
});
