import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Isaac } from '../src/protocol/isaac.ts';
import { openHostSession } from '../src/index.ts';

const inputs = {
  account: 'fixture',
  password: 'synthetic',
  deviceId: 1,
  checksums: new Uint8Array(40),
  clientSeed: Uint8Array.of(0, 0, 0, 1, 0, 0, 0, 2),
};
function transport() {
  const replies = [
    new Uint8Array(9),
    Uint8Array.of(0, 0, 0, 3, 0, 0, 0, 4),
    Uint8Array.of(2),
    Uint8Array.of(0, 0),
  ];
  return {
    receiver: null,
    failure: null,
    closed: false,
    async readExactly() {
      return replies.shift();
    },
    async write() {},
    close() {
      this.closed = true;
    },
    startStreaming(listener) {
      this.receiver = listener;
    },
    watchFailure(listener) {
      this.failure = listener;
    },
  };
}

test('separates read-only player capabilities from host lifecycle and credentials', async () => {
  const socket = transport();
  const result = await openHostSession(socket, inputs, new AbortController().signal);
  assert.equal(result.status, 'accepted');
  const { session } = result;
  assert.deepEqual(Object.keys(session.player), [
    'position',
    'inventory',
    'skills',
    'levelChanges',
    'runEnergy',
    'runMode',
    'npcs',
    'groundItems',
    'interfaces',
    'mainInterface',
    'dialogue',
    'messages',
    'isIdle',
    'localAnimation',
    'localHitmarks',
    'publicChat',
  ]);
  assert.deepEqual(session.player.position(), { status: 'unknown' });
  assert.deepEqual(session.player.runEnergy(), { status: 'unknown', percent: null });
  assert.equal('planLocalJourney' in session.player, false);
  assert.deepEqual(session.planLocalJourney({ x: 3200, z: 3200, level: 0 }), {
    kind: 'unavailable',
    reason: 'navigation-not-granted',
  });
  assert.ok(Object.isFrozen(session.player));
  const cipher = new Isaac([51, 52, 53, 54]);
  const bits = [
    [1, 1],
    [3, 2],
    [0, 2],
    [50, 7],
    [40, 7],
    [0, 2],
  ]
    .map(([n, size]) => n.toString(2).padStart(size, '0'))
    .join('');
  const player = Array.from({ length: Math.ceil(bits.length / 8) }, (_, i) =>
    parseInt(bits.slice(i * 8, i * 8 + 8).padEnd(8, '0'), 2),
  );
  socket.receiver(
    Uint8Array.from([
      (231 + cipher.nextInt) & 255,
      1,
      150,
      1,
      151,
      (167 + cipher.nextInt) & 255,
      0,
      player.length,
      ...player,
      (83 + cipher.nextInt) & 255,
      62,
    ]),
  );
  assert.deepEqual(session.player.position(), {
    status: 'known',
    tile: { x: 3250, z: 3248, level: 0 },
  });
  assert.deepEqual(session.player.runEnergy(), { status: 'known', percent: 62 });
  socket.failure('TRANSPORT_CLOSED');
  assert.deepEqual(session.player.position(), { status: 'stale' });
  assert.deepEqual(session.player.runEnergy(), { status: 'stale', percent: 62 });
  await assert.rejects(
    session.keepAlive(new AbortController().signal),
    /^Error: KEEPALIVE_FAILED$/,
  );
});

test('host login sanitizes underlying transport errors and closes the transport', async () => {
  const socket = transport();
  socket.readExactly = async () => {
    throw new Error('private transport detail');
  };
  await assert.rejects(
    openHostSession(socket, inputs, new AbortController().signal),
    /^Error: HOST_SESSION_FAILED$/,
  );
  assert.equal(socket.closed, true);
});

test('the host can drain server evidence once; scripts never see it', async () => {
  const socket = transport();
  const { session } = await openHostSession(socket, inputs, new AbortController().signal);
  assert.equal('drainEvidence' in session.player, false);
  assert.deepEqual(session.drainEvidence(), []);
  const cipher = new Isaac([51, 52, 53, 54]);
  const text = [...Buffer.from('You wield it.')];
  socket.receiver(Uint8Array.from([(161 + cipher.nextInt) & 255, text.length, ...text]));
  assert.deepEqual(session.drainEvidence(), [{ kind: 'message', text: 'You wield it.' }]);
  assert.deepEqual(session.drainEvidence(), []);
});

test('say exists only when granted, validates text, writes one cipher-framed message and rate limits', async () => {
  const plain = await openHostSession(transport(), inputs, new AbortController().signal);
  assert.equal(plain.session.player.say, undefined);
  const socket = transport();
  const written = [];
  socket.write = async (bytes) => {
    written.push(Uint8Array.from(bytes));
  };
  const result = await openHostSession(socket, inputs, new AbortController().signal, {
    chat: true,
  });
  const { player } = result.session;
  const base = written.length;
  assert.equal(typeof player.say, 'function');
  const signal = new AbortController().signal;
  assert.deepEqual(await player.say('', signal), {
    status: 'unknown',
    reason: 'invalid-text',
    requestSent: false,
  });
  assert.equal(written.length, base);
  const sent = await player.say('Hello', signal);
  assert.deepEqual(sent, { status: 'sent', reason: 'written', requestSent: true });
  assert.equal(written.length, base + 1);
  const frame = written[base];
  assert.equal(frame[1], frame.length - 2);
  assert.deepEqual([...frame.slice(2, 4)], [0, 0]);
  assert.equal((await player.say('Again', signal)).reason, 'rate-limited');
  assert.equal(written.length, base + 1);
});

test('public idle evidence expires using the host-owned clock', async () => {
  const socket = transport();
  let now = 10;
  const result = await openHostSession(socket, inputs, new AbortController().signal, {
    now: () => now,
  });
  assert.equal(result.status, 'accepted');
  const cipher = new Isaac([51, 52, 53, 54]);
  const bits = [
    [1, 1],
    [1, 2],
    [4, 3],
    [0, 1],
    [0, 8],
    [2047, 11],
  ]
    .map(([n, size]) => n.toString(2).padStart(size, '0'))
    .join('');
  const payload = Array.from({ length: Math.ceil(bits.length / 8) }, (_, i) =>
    parseInt(bits.slice(i * 8, i * 8 + 8).padEnd(8, '0'), 2),
  );
  socket.receiver(Uint8Array.from([(167 + cipher.nextInt) & 255, 0, payload.length, ...payload]));
  assert.deepEqual(result.session.player.isIdle(), {
    status: 'known',
    idle: false,
    evidence: 'movement-step',
  });
  now += 600;
  assert.deepEqual(result.session.player.isIdle(), { status: 'unknown' });
  socket.failure('TRANSPORT_CLOSED');
  assert.deepEqual(result.session.player.isIdle(), { status: 'stale' });
});
