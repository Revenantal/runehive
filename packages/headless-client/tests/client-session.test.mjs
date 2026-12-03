import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Isaac } from '../src/protocol/isaac.ts';
import { MovementSceneProvider } from '../src/navigation/movement-scene.ts';
import { MovementGate } from '../src/actions/movement-gate.ts';
import { openSession } from '../src/session/client-session.ts';

const inputs = {
  account: 'fixture',
  password: 'synthetic',
  deviceId: 1,
  checksums: new Uint8Array(40),
  clientSeed: Uint8Array.of(0, 0, 0, 1, 0, 0, 0, 2),
};
/** Supplies a fake server transport with a deterministic login response. */
function fake() {
  const replies = [
    new Uint8Array(9),
    Uint8Array.of(0, 0, 0, 3, 0, 0, 0, 4),
    Uint8Array.of(2),
    Uint8Array.of(0, 0),
  ];
  return {
    writes: [],
    closed: false,
    receiver: null,
    failure: null,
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
    startStreaming(receiver) {
      this.receiver = receiver;
    },
  };
}
/** Encodes one absolute local position in a player update. */
function teleport(localX = 50) {
  const bits = [
    [1, 1],
    [3, 2],
    [0, 2],
    [localX, 7],
    [40, 7],
    [0, 2],
  ]
    .map(([n, size]) => n.toString(2).padStart(size, '0'))
    .join('');
  return Array.from({ length: Math.ceil(bits.length / 8) }, (_, i) =>
    parseInt(bits.slice(i * 8, i * 8 + 8).padEnd(8, '0'), 2),
  );
}

test('composes login, incoming frames, keepalive and disconnect freshness', async () => {
  const transport = fake();
  const signal = new AbortController().signal;
  const opened = await openSession(transport, inputs, signal);
  assert.equal(opened.status, 'accepted');
  assert.deepEqual(opened.session.position(), { status: 'unknown' });
  const cipher = new Isaac([51, 52, 53, 54]);
  const payload = teleport();
  transport.receiver(
    Uint8Array.from([
      (231 + cipher.nextInt) & 255,
      1,
      150,
      1,
      151,
      (167 + cipher.nextInt) & 255,
      0,
      payload.length,
      ...payload,
    ]),
  );
  assert.deepEqual(opened.session.position(), {
    status: 'known',
    tile: { x: 3250, z: 3248, level: 0 },
  });
  await opened.session.keepAlive(signal);
  const outgoing = new Isaac([1, 2, 3, 4]);
  assert.deepEqual(transport.writes[2], [(120 + outgoing.nextInt) & 255]);
  transport.failure('TRANSPORT_CLOSED');
  assert.deepEqual(opened.session.position(), { status: 'stale' });
  await assert.rejects(opened.session.keepAlive(signal), /SESSION_CLOSED/);
});

test('movement remains unavailable until a reconciled scene provider is supplied', async () => {
  const transport = fake();
  const signal = new AbortController().signal;
  const opened = await openSession(transport, inputs, signal);
  const cipher = new Isaac([51, 52, 53, 54]);
  const payload = teleport();
  transport.receiver(
    Uint8Array.from([
      (231 + cipher.nextInt) & 255,
      1,
      150,
      1,
      151,
      (167 + cipher.nextInt) & 255,
      0,
      payload.length,
      ...payload,
    ]),
  );
  const result = await opened.session.moveTo({ x: 3251, z: 3248, level: 0 }, signal);
  assert.equal(result.reason, 'scene-or-position-unavailable');
  assert.equal(transport.writes.length, 2);
});

test('uses replayed scene only when an internal verifier explicitly accepts it', async () => {
  const transport = fake();
  const signal = new AbortController().signal;
  const assets = {
    origin: { x: 3200, z: 3200 },
    regions: [-1, 0, 1].flatMap((dx) =>
      [-1, 0, 1].map((dz) => ({ dx, dz, flags: new Uint8Array(4 * 4096), placements: [] })),
    ),
    definitions: new Map(),
    maximumFootprint: 1,
  };
  let accepted = false;
  const provider = (freshness) =>
    new MovementSceneProvider(
      assets,
      freshness,
      () => session.sceneJournal(),
      () => session.position(),
      () => accepted,
      () => ({
        origin: { x: 3216, z: 3216 },
        level: 0,
        observed: new Uint8Array(4096).fill(1),
        ticket: { isCurrent: () => true },
      }),
    ).capture();
  const opened = await openSession(transport, inputs, signal, provider);
  const session = opened.session;
  const cipher = new Isaac([51, 52, 53, 54]);
  const initial = teleport();
  transport.receiver(
    Uint8Array.from([
      (231 + cipher.nextInt) & 255,
      1,
      150,
      1,
      151,
      (167 + cipher.nextInt) & 255,
      0,
      initial.length,
      ...initial,
    ]),
  );
  for (const x of [24, 32, 40, 48, 56, 64, 72])
    for (const z of [16, 24, 32, 40, 48, 56, 64])
      transport.receiver(Uint8Array.from([(153 + cipher.nextInt) & 255, x, z]));
  transport.receiver(Uint8Array.from([(167 + cipher.nextInt) & 255, 0, 1, 0]));
  const destination = { x: 3251, z: 3248, level: 0 };
  assert.equal((await session.moveTo(destination, signal)).reason, 'scene-or-position-unavailable');
  assert.equal(transport.writes.length, 2);
  accepted = true;
  const movement = session.moveTo(destination, signal);
  await Promise.resolve();
  assert.equal(transport.writes.length, 3);
  const arrived = teleport(51);
  transport.receiver(
    Uint8Array.from([(167 + cipher.nextInt) & 255, 0, arrived.length, ...arrived]),
  );
  assert.equal((await movement).status, 'completed');
});

test('a player-zone change invalidates an active scene, then allows a freshly checked walk', async () => {
  const transport = fake();
  const signal = new AbortController().signal;
  const grid = { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) };
  const sceneProvider = (freshness) => ({
    origin: { x: 3200, z: 3200 },
    level: 0,
    grid,
    ticket: freshness.commitCapture(freshness.beginCapture(), true),
  });
  const opened = await openSession(transport, inputs, signal, sceneProvider);
  const cipher = new Isaac([51, 52, 53, 54]);
  const initial = teleport();
  transport.receiver(
    Uint8Array.from([
      (231 + cipher.nextInt) & 255,
      1,
      150,
      1,
      151,
      (167 + cipher.nextInt) & 255,
      0,
      initial.length,
      ...initial,
    ]),
  );
  const destination = { x: 3251, z: 3248, level: 0 };
  const movement = opened.session.moveTo(destination, signal);
  await Promise.resolve();
  const crossed = teleport(56);
  transport.receiver(
    Uint8Array.from([(167 + cipher.nextInt) & 255, 0, crossed.length, ...crossed]),
  );
  assert.deepEqual(await movement, { status: 'unknown', reason: 'observation-invalidated' });
  const stop = new AbortController();
  const nextDestination = { x: 3257, z: 3248, level: 0 };
  const next = opened.session.moveTo(nextDestination, stop.signal);
  await Promise.resolve();
  assert.equal(transport.writes.length, 4, 'a new walk was planned from fresh evidence and sent');
  stop.abort();
  assert.equal((await next).status, 'unknown');
  assert.equal(
    (await opened.session.moveTo(nextDestination, signal)).reason,
    'action-unresolved',
    'a cancelled walk stays gated',
  );
});

test('a partially received player frame invalidates active movement; a later observed arrival is not a completion', async () => {
  const transport = fake();
  const signal = new AbortController().signal;
  const grid = { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) };
  const sceneProvider = (freshness) => ({
    origin: { x: 3200, z: 3200 },
    level: 0,
    grid,
    ticket: freshness.commitCapture(freshness.beginCapture(), true),
  });
  const opened = await openSession(transport, inputs, signal, sceneProvider);
  const cipher = new Isaac([51, 52, 53, 54]);
  const initial = teleport();
  transport.receiver(
    Uint8Array.from([
      (231 + cipher.nextInt) & 255,
      1,
      150,
      1,
      151,
      (167 + cipher.nextInt) & 255,
      0,
      initial.length,
      ...initial,
    ]),
  );
  const destination = { x: 3251, z: 3248, level: 0 };
  const movement = opened.session.moveTo(destination, signal);
  await Promise.resolve();
  const arrived = teleport(51);
  transport.receiver(Uint8Array.of((167 + cipher.nextInt) & 255));
  assert.deepEqual(await movement, { status: 'unknown', reason: 'observation-invalidated' });
  transport.receiver(Uint8Array.from([0, arrived.length, ...arrived]));
  // The earlier walk stays unknown; a new request for an observed tile sends nothing.
  assert.deepEqual(await opened.session.moveTo(destination, signal), {
    status: 'completed',
    reason: 'already-observed-at-destination',
  });
  assert.equal(transport.writes.length, 3);
});

test('a shared gate preserves uncertain movement through a replacement session', async () => {
  const first = fake();
  const signal = new AbortController().signal;
  const guard = new MovementGate();
  const grid = { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) };
  const sceneProvider = (freshness) => ({
    origin: { x: 3200, z: 3200 },
    level: 0,
    grid,
    ticket: freshness.commitCapture(freshness.beginCapture(), true),
  });
  const opened = await openSession(first, inputs, signal, sceneProvider, guard);
  const cipher = new Isaac([51, 52, 53, 54]);
  const initial = teleport();
  first.receiver(
    Uint8Array.from([
      (231 + cipher.nextInt) & 255,
      1,
      150,
      1,
      151,
      (167 + cipher.nextInt) & 255,
      0,
      initial.length,
      ...initial,
    ]),
  );
  const destination = { x: 3251, z: 3248, level: 0 };
  const action = opened.session.moveTo(destination, signal);
  await Promise.resolve();
  opened.session.close();
  assert.deepEqual(await action, { status: 'unknown', reason: 'observation-invalidated' });
  assert.equal(guard.snapshot().status, 'unknown');
  const next = fake();
  const reopened = await openSession(next, inputs, signal, sceneProvider, guard);
  const nextCipher = new Isaac([51, 52, 53, 54]);
  const arrival = teleport(51);
  next.receiver(
    Uint8Array.from([
      (231 + nextCipher.nextInt) & 255,
      1,
      150,
      1,
      151,
      (167 + nextCipher.nextInt) & 255,
      0,
      arrival.length,
      ...arrival,
    ]),
  );
  assert.equal(guard.snapshot().status, 'unknown');
  assert.equal(
    (await reopened.session.moveTo({ ...destination, z: 3249 }, signal)).reason,
    'action-unresolved',
  );
  assert.equal(next.writes.length, 2);
  reopened.session.close();
});

test('coordinates a synthetic safe scene with encoded movement and observed arrival', async () => {
  const transport = fake();
  const signal = new AbortController().signal;
  const grid = { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) };
  const sceneProvider = (freshness) => ({
    origin: { x: 3200, z: 3200 },
    level: 0,
    grid,
    ticket: freshness.commitCapture(freshness.beginCapture(), true),
  });
  const opened = await openSession(transport, inputs, signal, sceneProvider);
  const cipher = new Isaac([51, 52, 53, 54]);
  const initial = teleport();
  transport.receiver(
    Uint8Array.from([
      (231 + cipher.nextInt) & 255,
      1,
      150,
      1,
      151,
      (167 + cipher.nextInt) & 255,
      0,
      initial.length,
      ...initial,
    ]),
  );
  const movement = opened.session.moveTo({ x: 3251, z: 3248, level: 0 }, signal);
  await Promise.resolve();
  assert.equal(transport.writes.length, 3);
  assert.deepEqual(await opened.session.requestLogout(signal), { status: 'unknown' });
  const arrived = teleport(51);
  transport.receiver(
    Uint8Array.from([(167 + cipher.nextInt) & 255, 0, arrived.length, ...arrived]),
  );
  assert.deepEqual(await movement, { status: 'completed', reason: 'arrival-observed' });
});

test('human input is framed with the session cipher in order with the bot keepalive', async () => {
  const transport = fake();
  const signal = new AbortController().signal;
  const { session } = await openSession(transport, inputs, signal);
  const cipher = new Isaac([1, 2, 3, 4]);
  const loginWrites = transport.writes.length;
  await session.keepAlive(signal);
  await session.sendHumanInput([{ opcode: 51, payload: new Uint8Array(0) }], signal);
  await session.keepAlive(signal);
  assert.deepEqual(transport.writes.slice(loginWrites), [
    [(120 + cipher.nextInt) & 255],
    [(51 + cipher.nextInt) & 255],
    [(120 + cipher.nextInt) & 255],
  ]);
});

test('human input is refused after closing and rejects non-intent packets', async () => {
  const transport = fake();
  const signal = new AbortController().signal;
  const { session } = await openSession(transport, inputs, signal);
  await assert.rejects(
    () => session.sendHumanInput([{ opcode: 224, payload: new Uint8Array(2) }], signal),
    /INVALID_HUMAN_PACKET|SESSION_CLOSED/,
  );
  session.close();
  await assert.rejects(
    () => session.sendHumanInput([{ opcode: 51, payload: new Uint8Array(0) }], signal),
    /SESSION_CLOSED/,
  );
});

/** Opens a session with a fresh synthetic scene and sends one walk from the initial position. */
async function sessionWithWalk() {
  const transport = fake();
  const grid = { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) };
  const sceneProvider = (freshness) => ({
    origin: { x: 3200, z: 3200 },
    level: 0,
    grid,
    ticket: freshness.commitCapture(freshness.beginCapture(), true),
  });
  const opened = await openSession(transport, inputs, new AbortController().signal, sceneProvider);
  const cipher = new Isaac([51, 52, 53, 54]);
  const initial = teleport();
  transport.receiver(
    Uint8Array.from([
      (231 + cipher.nextInt) & 255,
      1,
      150,
      1,
      151,
      (167 + cipher.nextInt) & 255,
      0,
      initial.length,
      ...initial,
    ]),
  );
  const stop = new AbortController();
  const movement = opened.session.moveTo({ x: 3251, z: 3248, level: 0 }, stop.signal);
  await Promise.resolve();
  return { transport, session: opened.session, movement, stop, cipher };
}

test('logout is attempted after a walk lost its scene evidence, but not while a walk is active', async () => {
  const active = await sessionWithWalk();
  const before = active.transport.writes.length;
  assert.deepEqual(await active.session.requestLogout(AbortSignal.timeout(50)), {
    status: 'unknown',
  });
  assert.equal(active.transport.writes.length, before, 'an active walk blocks the logout write');
  active.stop.abort();
  await active.movement;

  const changed = await sessionWithWalk();
  const crossed = teleport(56);
  changed.transport.receiver(
    Uint8Array.from([(167 + changed.cipher.nextInt) & 255, 0, crossed.length, ...crossed]),
  );
  assert.equal((await changed.movement).reason, 'observation-invalidated');
  const written = changed.transport.writes.length;
  await changed.session.requestLogout(AbortSignal.timeout(50));
  assert.equal(changed.transport.writes.length, written + 1, 'the logout click was written');
});

test('a cancelled walk still blocks logout and a human-interrupted walk does not', async () => {
  const cancelled = await sessionWithWalk();
  cancelled.stop.abort();
  assert.equal((await cancelled.movement).status, 'unknown');
  const before = cancelled.transport.writes.length;
  await cancelled.session.requestLogout(AbortSignal.timeout(50));
  assert.equal(cancelled.transport.writes.length, before, 'a timeout or cancellation stays gated');

  const human = await sessionWithWalk();
  await human.session.sendHumanInput(
    [{ opcode: 51, payload: new Uint8Array(0) }],
    AbortSignal.timeout(500),
  );
  assert.equal((await human.movement).reason, 'human-input-observed');
  const written = human.transport.writes.length;
  await human.session.requestLogout(AbortSignal.timeout(50));
  assert.equal(human.transport.writes.length, written + 1);
});
