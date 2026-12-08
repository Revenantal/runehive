import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SessionObservations } from '../src/session/observations.ts';
import { MovementController } from '../src/actions/movement-controller.ts';

/** Packs a local teleport into the player update bit section. */
function teleport(x = 50, z = 40) {
  const bits = [
    [1, 1],
    [3, 2],
    [0, 2],
    [x, 7],
    [z, 7],
    [0, 2],
  ]
    .map(([n, size]) => n.toString(2).padStart(size, '0'))
    .join('');
  return Uint8Array.from(
    Array.from({ length: Math.ceil(bits.length / 8) }, (_, i) =>
      parseInt(bits.slice(i * 8, i * 8 + 8).padEnd(8, '0'), 2),
    ),
  );
}

test('decodes fragmented region and player packets and invalidates on disconnect', () => {
  const session = new SessionObservations({ nextInt: 0 });
  const p = teleport();
  const bytes = Uint8Array.from([231, 1, 150, 1, 151, 167, 0, p.length, ...p]);
  for (const byte of bytes) session.receive(Uint8Array.of(byte));
  assert.deepEqual(session.snapshot(), { status: 'known', tile: { x: 3250, z: 3248, level: 0 } });
  session.receive(Uint8Array.from([153, 40, 48, 138, 0x23, 40, 0, 7]));
  assert.deepEqual(
    session.journal.snapshot().events.map((event) => event.kind),
    ['player-update-boundary', 'reset', 'location'],
  );
  session.disconnect();
  assert.deepEqual(session.snapshot(), { status: 'stale' });
  assert.deepEqual(session.journal.snapshot(), { status: 'stale' });
  assert.equal(session.error, 'DISCONNECTED');
});

test('records framed run energy and invalidates it on disconnect', () => {
  const session = new SessionObservations({ nextInt: 0 });
  session.receive(Uint8Array.from([83]));
  assert.deepEqual(session.evidence.runEnergy(), { status: 'unknown', percent: null });
  session.receive(Uint8Array.from([42]));
  assert.deepEqual(session.evidence.runEnergy(), { status: 'known', percent: 42 });
  session.receive(Uint8Array.from([203, 0, 173, 1]));
  assert.deepEqual(session.evidence.runMode(), { status: 'known', mode: 'run' });
  session.disconnect();
  assert.deepEqual(session.evidence.runEnergy(), { status: 'stale', percent: 42 });
  assert.deepEqual(session.evidence.runMode(), { status: 'stale', mode: 'run' });
});

test('crossing a zone invalidates previously issued scene tickets', () => {
  const session = new SessionObservations({ nextInt: 0 });
  const update = (payload) => Uint8Array.from([167, 0, payload.length, ...payload]);
  session.receive(Uint8Array.from([231, 1, 150, 1, 151]));
  session.receive(update(teleport()));
  const ticket = session.scene.commitCapture(session.scene.beginCapture(), true);
  assert.equal(ticket.isCurrent(), true);
  session.receive(update(teleport(51)));
  assert.equal(ticket.isCurrent(), true);
  session.receive(update(teleport(56)));
  assert.equal(ticket.isCurrent(), false);
  assert.equal(session.journal.snapshot().status, 'available');
});

test('a settled walk can observe arrival before the crossing invalidates its ticket', async () => {
  const actions = { movement: null };
  const session = new SessionObservations({ nextInt: 0 }, () =>
    actions.movement?.update(session.snapshot()),
  );
  const update = (payload) => Uint8Array.from([167, 0, payload.length, ...payload]);
  session.receive(Uint8Array.from([231, 1, 150, 1, 151]));
  session.receive(update(teleport(55)));
  const ticket = session.scene.commitCapture(session.scene.beginCapture(), true);
  actions.movement = new MovementController({
    position: () => session.snapshot(),
    scene: () => ({
      origin: { x: 3200, z: 3200 },
      level: 0,
      grid: { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) },
      ticket,
    }),
    send: async () => {},
  });
  const walk = actions.movement.moveTo(
    { x: 3256, z: 3248, level: 0 },
    new AbortController().signal,
  );
  await Promise.resolve();
  session.receive(update(teleport(56)));
  assert.deepEqual(await walk, { status: 'completed', reason: 'arrival-observed' });
  assert.equal(ticket.isCurrent(), false);
});

test('a crossing short of the destination remains unknown', async () => {
  const actions = { movement: null };
  const session = new SessionObservations({ nextInt: 0 }, () =>
    actions.movement?.update(session.snapshot()),
  );
  const update = (payload) => Uint8Array.from([167, 0, payload.length, ...payload]);
  session.receive(Uint8Array.from([231, 1, 150, 1, 151]));
  session.receive(update(teleport(55)));
  const ticket = session.scene.commitCapture(session.scene.beginCapture(), true);
  actions.movement = new MovementController({
    position: () => session.snapshot(),
    scene: () => ({
      origin: { x: 3200, z: 3200 },
      level: 0,
      grid: { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) },
      ticket,
    }),
    send: async () => {},
  });
  const walk = actions.movement.moveTo(
    { x: 3257, z: 3248, level: 0 },
    new AbortController().signal,
  );
  await Promise.resolve();
  session.receive(update(teleport(56)));
  assert.equal((await walk).status, 'unknown');
});

test('an unsettled walk remains unknown when its arrival crosses a zone', async () => {
  const actions = { movement: null };
  let settle;
  const session = new SessionObservations({ nextInt: 0 }, () =>
    actions.movement?.update(session.snapshot()),
  );
  const update = (payload) => Uint8Array.from([167, 0, payload.length, ...payload]);
  session.receive(Uint8Array.from([231, 1, 150, 1, 151]));
  session.receive(update(teleport(55)));
  const ticket = session.scene.commitCapture(session.scene.beginCapture(), true);
  actions.movement = new MovementController({
    position: () => session.snapshot(),
    scene: () => ({
      origin: { x: 3200, z: 3200 },
      level: 0,
      grid: { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) },
      ticket,
    }),
    send: () =>
      new Promise((resolve) => {
        settle = resolve;
      }),
  });
  const walk = actions.movement.moveTo(
    { x: 3256, z: 3248, level: 0 },
    new AbortController().signal,
  );
  session.receive(update(teleport(56)));
  settle();
  assert.equal((await walk).status, 'unknown');
});

test('unknown framing and malformed player updates fail closed', () => {
  const invalid = new SessionObservations({ nextInt: 0 });
  invalid.receive(Uint8Array.from([231, 1, 150, 1, 151, 167, 0, 1, 0xe0]));
  assert.equal(invalid.error, 'INVALID_STATE_PACKET');
  assert.deepEqual(invalid.snapshot(), { status: 'unknown' });
  const unknown = new SessionObservations({ nextInt: 0 });
  unknown.receive(Uint8Array.of(255));
  assert.equal(unknown.error, 'UNKNOWN_PACKET');
});

test('a walk that arrives on the tick of a build-area rebuild is still completed', async () => {
  const actions = { movement: null };
  const session = new SessionObservations({ nextInt: 0 }, () =>
    actions.movement?.update(session.snapshot()),
  );
  const update = (payload) => Uint8Array.from([167, 0, payload.length, ...payload]);
  session.receive(Uint8Array.from([231, 1, 150, 1, 151]));
  session.receive(update(teleport(55)));
  const ticket = session.scene.commitCapture(session.scene.beginCapture(), true);
  actions.movement = new MovementController({
    position: () => session.snapshot(),
    scene: () => ({
      origin: { x: 3200, z: 3200 },
      level: 0,
      grid: { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) },
      ticket,
    }),
    send: async () => {},
  });
  const walk = actions.movement.moveTo(
    { x: 3256, z: 3248, level: 0 },
    new AbortController().signal,
  );
  await Promise.resolve();
  const arrival = update(teleport(56));
  session.receive(Uint8Array.from([231, 1, 150, 1, 151, ...arrival]));
  assert.deepEqual(await walk, { status: 'completed', reason: 'arrival-observed' });
  assert.equal(ticket.isCurrent(), false);
});

test('a rebuild without a following player update still retires the scene', () => {
  const session = new SessionObservations({ nextInt: 0 });
  session.receive(Uint8Array.from([231, 1, 150, 1, 151]));
  session.receive(Uint8Array.from([167, 0, 4, ...teleport(55).slice(0, 4)]).slice(0, 0));
  const ticket = session.scene.commitCapture(session.scene.beginCapture(), true);
  session.receive(Uint8Array.from([231, 1, 150, 1, 151]));
  assert.equal(ticket.isCurrent(), false);
});

test('zone headers and object updates keep a scene current; a location change does not', () => {
  const session = new SessionObservations({ nextInt: 0 });
  session.receive(Uint8Array.from([231, 1, 150, 1, 151]));
  const p = teleport();
  session.receive(Uint8Array.from([167, 0, p.length, ...p]));
  session.receive(Uint8Array.from([153, 40, 48]));
  const ticket = session.scene.commitCapture(session.scene.beginCapture(), true);
  assert.equal(ticket.isCurrent(), true);
  // A partial-update header alone, then an object-spawn operation, change no collision.
  session.receive(Uint8Array.from([32, 40, 48]));
  assert.equal(ticket.isCurrent(), true);
  session.receive(Uint8Array.from([81, 0x11, 0, 5, 0, 1]));
  assert.equal(ticket.isCurrent(), true);
  // A location change does.
  session.receive(Uint8Array.from([138, 0x23, 40, 0, 7]));
  assert.equal(ticket.isCurrent(), false);
});
