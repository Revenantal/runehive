import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendDevGrant } from '../../tools/headless-client/dev-grant.mjs';
import { createDevGrantSession } from '../../tools/headless-client/staff-grant-session.mjs';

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

test('staff session reuses one connection for serialized grants and closes on shutdown', async () => {
  const f = fixture();
  let connections = 0;
  const session = createDevGrantSession({
    ...f.options,
    connect: () => {
      connections++;
      return {};
    },
  });
  const [first, second] = await Promise.all([
    session.grant(f.options),
    session.grant({ ...f.options, item: 'bronze_sword' }),
  ]);
  assert.deepEqual([first.status, second.status], ['submitted', 'submitted']);
  assert.equal(connections, 1);
  assert.equal(f.writes.length, 4);
  assert.equal(f.writes[2].subarray(2).toString('ascii'), 'giveother test bronze_axe 1\n');
  assert.equal(f.writes[3].subarray(2).toString('ascii'), 'giveother test bronze_sword 1\n');
  assert.equal(f.closed(), false);
  session.close();
  assert.equal(f.closed(), true);
  assert.equal((await session.grant(f.options)).status, 'unknown');
  assert.equal(connections, 1);
});

test('staff session expires after idle and opens a fresh connection only on the next grant', async () => {
  const fixtures = [fixture(), fixture()];
  let index = 0;
  const session = createDevGrantSession({
    ...fixtures[0].options,
    idleMs: 10,
    connect: () => ({}),
    makeTransport: () => fixtures[index++].options.makeTransport(),
  });
  assert.equal((await session.grant(fixtures[0].options)).status, 'submitted');
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(fixtures[0].closed(), true);
  assert.equal(index, 1);
  assert.equal((await session.grant(fixtures[0].options)).status, 'submitted');
  assert.equal(index, 2);
  session.close();
  assert.equal(fixtures[1].closed(), true);
});

test('staff write failure stays unknown and discards the connection', async () => {
  const f = fixture();
  const transport = f.options.makeTransport();
  const write = transport.write;
  let count = 0;
  transport.write = async (...args) => {
    if (++count === 3) throw new Error('connection lost');
    return write(...args);
  };
  const session = createDevGrantSession({ ...f.options, makeTransport: () => transport });
  assert.deepEqual(await session.grant(f.options), { status: 'unknown', stage: 'command' });
  assert.equal(f.closed(), true);
  session.close();
});

test('cancelled queued grant is never sent', async () => {
  const f = fixture();
  const transport = f.options.makeTransport();
  const write = transport.write;
  let release;
  let writing;
  const entered = new Promise((resolve) => (writing = resolve));
  let count = 0;
  transport.write = async (...args) => {
    if (++count === 3) {
      writing();
      await new Promise((resolve) => (release = resolve));
    }
    return write(...args);
  };
  const session = createDevGrantSession({ ...f.options, makeTransport: () => transport });
  const first = session.grant(f.options);
  await entered;
  const controller = new AbortController();
  const second = session.grant({ ...f.options, signal: controller.signal });
  controller.abort();
  release();
  assert.equal((await first).status, 'submitted');
  assert.deepEqual(await second, { status: 'unknown', stage: 'before-command' });
  assert.equal(f.writes.length, 3);
  session.close();
});

test('asynchronous staff transport failure closes the connection', async () => {
  const f = fixture();
  const transport = f.options.makeTransport();
  let fail;
  transport.watchFailure = (callback) => (fail = callback);
  transport.startStreaming = () => {};
  const session = createDevGrantSession({ ...f.options, makeTransport: () => transport });
  assert.equal((await session.grant(f.options)).status, 'submitted');
  fail('closed');
  assert.equal(f.closed(), true);
  session.close();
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
  assert.equal(parseBotArguments([]).devGrants, false);
  assert.equal(parseBotArguments(['--dev-grants']).devGrants, true);
});
