import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SessionObservations } from '../src/session/observations.ts';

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

test('unknown framing and malformed player updates fail closed', () => {
  const invalid = new SessionObservations({ nextInt: 0 });
  invalid.receive(Uint8Array.from([231, 1, 150, 1, 151, 167, 0, 1, 0xe0]));
  assert.equal(invalid.error, 'INVALID_STATE_PACKET');
  assert.deepEqual(invalid.snapshot(), { status: 'unknown' });
  const unknown = new SessionObservations({ nextInt: 0 });
  unknown.receive(Uint8Array.of(255));
  assert.equal(unknown.error, 'UNKNOWN_PACKET');
});
