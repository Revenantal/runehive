import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PublicChatTracker } from '../src/state/public-chat.ts';
import { unpackWord } from '../src/protocol/word-pack.ts';

function bits(values) {
  let text = values.map(([value, width]) => value.toString(2).padStart(width, '0')).join('');
  text = text.padEnd(Math.ceil(text.length / 8) * 8, '0');
  return Buffer.from(text.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
}

test('decodes pinned-client packed text and rejects malformed codes', () => {
  assert.equal(unpackWord(Uint8Array.of(0x61, 0xbb, 0x40)), 'Hello ');
  assert.equal(unpackWord(Uint8Array.of(0xff)), ']');
  assert.equal(unpackWord(Uint8Array.of(0x1d)), null);
});

test('tracks remote slots and copies a packed message', () => {
  const tracker = new PublicChatTracker();
  const added = bits([
    [0, 1],
    [0, 8],
    [42, 11],
    [0, 5],
    [0, 5],
    [0, 1],
    [0, 1],
    [2047, 11],
  ]);
  assert.deepEqual(tracker.apply(added), []);
  const update = bits([
    [0, 1],
    [1, 8],
    [1, 1],
    [0, 2],
    [2047, 11],
  ]);
  const payload = Buffer.concat([update, Buffer.from([0x40, 0, 0, 0, 3, 0x61, 0xbb, 0x40])]);
  const result = tracker.apply(payload);
  assert.equal(result[0].source, 'remote');
  assert.equal(unpackWord(result[0].packed), 'Hello ');
  payload.fill(0);
  assert.equal(unpackWord(result[0].packed), 'Hello ');
});

test('reads local chat with earlier appearance and overhead-text fields', () => {
  const tracker = new PublicChatTracker();
  const local = bits([
    [1, 1],
    [0, 2],
    [0, 8],
    [2047, 11],
  ]);
  const payload = Buffer.concat([
    local,
    Buffer.from([0x49, 2, 0xaa, 0xbb, 0x68, 0x69, 10, 1, 2, 0, 3, 0x61, 0xbb, 0x40]),
  ]);
  const result = tracker.apply(payload);
  assert.equal(result.length, 1);
  assert.equal(result[0].source, 'local');
  assert.equal(result[0].colour, 1);
  assert.equal(result[0].effect, 2);
  assert.equal(unpackWord(result[0].packed), 'Hello ');
});

test('returns null permanently after malformed player history', () => {
  const tracker = new PublicChatTracker();
  const local = bits([
    [1, 1],
    [0, 2],
    [0, 8],
    [2047, 11],
  ]);
  assert.equal(tracker.apply(Buffer.concat([local, Buffer.from([0x40, 0])])), null);
  assert.equal(tracker.apply(Buffer.concat([local, Buffer.from([0x40, 0, 0, 0, 1, 0x10])])), null);
});

test('log keeps only lines with a known sender, bounded, with sequence numbers', async () => {
  const { PublicChatLog } = await import('../src/state/public-chat-log.ts');
  const log = new PublicChatLog();
  assert.equal(log.view(0).status, 'unknown');
  // A local chat update with no observed appearance has no known sender and is dropped.
  const local = bits([
    [1, 1],
    [0, 2],
    [0, 8],
    [2047, 11],
  ]);
  log.apply(Buffer.concat([local, Buffer.from([0x40, 0, 0, 0, 3, 0x61, 0xbb, 0x40])]));
  assert.deepEqual(log.view(0), { status: 'known', messages: [], missed: false });
  log.invalidate();
  assert.equal(log.view(0).status, 'stale');
});

test('learns a sender name from an appearance block and reuses it for later chat', async () => {
  const { PublicChatLog } = await import('../src/state/public-chat-log.ts');
  const hash = [...'test'].reduce((n, c) => n * 37n + BigInt(c.charCodeAt(0) - 96), 0n);
  const name = [];
  for (let i = 7; i >= 0; i--) name.push(Number((hash >> BigInt(i * 8)) & 0xffn));
  const appearance = [
    0,
    0,
    ...new Array(12).fill(0),
    ...new Array(5).fill(0),
    ...new Array(14).fill(0),
    ...name,
    3,
    0,
    0,
  ];
  const header = bits([
    [1, 1],
    [0, 2],
    [0, 8],
    [2047, 11],
  ]);
  const log = new PublicChatLog();
  log.apply(
    Buffer.concat([
      header,
      Buffer.from([0x41, appearance.length, ...appearance, 0, 0, 0, 3, 0x61, 0xbb, 0x40]),
    ]),
  );
  let view = log.view(0);
  assert.deepEqual(
    view.messages.map((m) => [m.seq, m.sender, m.local, m.text]),
    [[1, 'Test', true, 'Hello ']],
  );
  const later = bits([
    [1, 1],
    [0, 2],
    [0, 8],
    [2047, 11],
  ]);
  log.apply(Buffer.concat([later, Buffer.from([0x40, 0, 0, 0, 3, 0x61, 0xbb, 0x40])]));
  view = log.view(1);
  assert.deepEqual(
    view.messages.map((m) => m.seq),
    [2],
  );
  assert.equal(view.messages[0].sender, 'Test');
});

test('packs chat text so the pinned decoder reads it back, and refuses unsupported text', async () => {
  const { packWord, unpackWord: unpack } = await import('../src/protocol/word-pack.ts');
  for (const text of ['Hello', 'Hi!', 'Hello there. How are you?', 'a', 'ab']) {
    const roundTrip = unpack(packWord(text));
    assert.equal(roundTrip.toLowerCase().trimEnd(), text.toLowerCase().trimEnd());
  }
  assert.throws(() => packWord(''), RangeError);
  assert.throws(() => packWord('x'.repeat(81)), RangeError);
  assert.throws(() => packWord('hello ☃'), RangeError);
  assert.throws(() => packWord(5), RangeError);
});

test('records only complete local animation instructions without inferring idleness', async () => {
  const { PublicChatLog } = await import('../src/state/public-chat-log.ts');
  const log = new PublicChatLog();
  assert.deepEqual(log.animation(), { status: 'unknown', instruction: null });
  const local = bits([
    [1, 1],
    [0, 2],
    [0, 8],
    [2047, 11],
  ]);
  log.apply(Buffer.concat([local, Buffer.from([2, 0x12, 0x34, 7])]));
  assert.deepEqual(log.animation(), {
    status: 'known',
    instruction: { sequence: 1, animation: 0x1234, delay: 7 },
  });
  const noUpdate = bits([
    [0, 1],
    [0, 8],
    [2047, 11],
  ]);
  log.apply(noUpdate);
  assert.equal(log.animation().instruction.animation, 0x1234, 'silence does not establish idle');
  log.apply(Buffer.concat([local, Buffer.from([2, 0xff, 0xff, 0])]));
  assert.deepEqual(log.animation().instruction, { sequence: 2, animation: null, delay: 0 });
  assert.deepEqual(log.isIdle(), { status: 'unknown' });
  log.apply(Buffer.concat([local, Buffer.from([2, 0, 1])]));
  assert.deepEqual(log.animation(), {
    status: 'stale',
    instruction: { sequence: 2, animation: null, delay: 0 },
  });
});

test('remote animation masks do not become local observations', async () => {
  const { PublicChatLog } = await import('../src/state/public-chat-log.ts');
  const log = new PublicChatLog();
  const added = bits([
    [0, 1],
    [0, 8],
    [42, 11],
    [0, 5],
    [0, 5],
    [0, 1],
    [0, 1],
    [2047, 11],
  ]);
  log.apply(added);
  const remote = bits([
    [0, 1],
    [1, 8],
    [1, 1],
    [0, 2],
    [2047, 11],
  ]);
  log.apply(Buffer.concat([remote, Buffer.from([2, 0, 9, 0])]));
  assert.deepEqual(log.animation(), { status: 'unknown', instruction: null });
});

test('idle observation reports only an explicitly observed local movement step', async () => {
  const { PublicChatLog } = await import('../src/state/public-chat-log.ts');
  let now = 1000;
  const log = new PublicChatLog(() => now);
  assert.deepEqual(log.isIdle(), { status: 'unknown' });
  const move = bits([
    [1, 1],
    [1, 2],
    [4, 3],
    [0, 1],
    [0, 8],
    [2047, 11],
  ]);
  log.apply(move);
  assert.deepEqual(log.isIdle(), { status: 'known', idle: false, evidence: 'movement-step' });
  now = 1599;
  assert.deepEqual(log.isIdle(), { status: 'known', idle: false, evidence: 'movement-step' });
  now = 1600;
  assert.deepEqual(log.isIdle(), { status: 'unknown' }, 'expiry does not imply idle');
  now = 1500;
  assert.deepEqual(
    log.isIdle(),
    { status: 'unknown' },
    'expired evidence cannot become fresh again',
  );
  now = 1600;
  log.apply(move);
  now = 1599;
  assert.deepEqual(log.isIdle(), { status: 'unknown' }, 'a backward clock invalidates freshness');
  now = 1600;
  assert.deepEqual(log.isIdle(), { status: 'unknown' }, 'invalidated evidence stays unknown');
  now = 2000;
  log.apply(move);
  now = 2100;
  assert.equal(log.isIdle().status, 'known');
  now = 2050;
  assert.equal(
    log.isIdle().status,
    'unknown',
    'even a small clock regression invalidates evidence',
  );
  now = 2100;
  assert.equal(log.isIdle().status, 'unknown');
  const noMove = bits([
    [0, 1],
    [0, 8],
    [2047, 11],
  ]);
  log.apply(noMove);
  assert.deepEqual(log.isIdle(), { status: 'unknown' }, 'silence never proves idle');
  log.apply(move);
  log.apply(Uint8Array.of(0xff));
  assert.deepEqual(
    log.isIdle(),
    { status: 'stale' },
    'malformed data cannot preserve a current claim',
  );
});

test('unavailable or invalid clocks cannot establish current movement evidence', async () => {
  const { PublicChatLog } = await import('../src/state/public-chat-log.ts');
  const move = bits([
    [1, 1],
    [1, 2],
    [4, 3],
    [0, 1],
    [0, 8],
    [2047, 11],
  ]);
  for (const now of [
    undefined,
    () => NaN,
    () => {
      throw new Error('clock');
    },
  ]) {
    const log = new PublicChatLog(now);
    log.apply(move);
    assert.deepEqual(log.isIdle(), { status: 'unknown' });
  }
});

test('a remote movement update does not imply the local character moved', async () => {
  const { PublicChatLog } = await import('../src/state/public-chat-log.ts');
  const log = new PublicChatLog();
  log.apply(
    bits([
      [0, 1],
      [0, 8],
      [42, 11],
      [0, 5],
      [0, 5],
      [0, 1],
      [0, 1],
      [2047, 11],
    ]),
  );
  log.apply(
    bits([
      [0, 1],
      [1, 8],
      [1, 1],
      [1, 2],
      [4, 3],
      [0, 1],
      [2047, 11],
    ]),
  );
  assert.deepEqual(log.isIdle(), { status: 'unknown' });
});

test('records only complete local hitmarks, preserving gaps and stale evidence', async () => {
  const { PublicChatLog } = await import('../src/state/public-chat-log.ts');
  const log = new PublicChatLog();
  const local = bits([
    [1, 1],
    [0, 2],
    [0, 8],
    [2047, 11],
  ]);
  assert.deepEqual(log.localHitmarks(0), { status: 'unknown', events: [], missed: false });
  const packet = Buffer.concat([local, Buffer.from([0x90, 0x04, 3, 1, 7, 10, 0, 0, 7, 10])]);
  log.apply(packet);
  assert.deepEqual(log.localHitmarks(0), {
    status: 'known',
    events: [
      { seq: 1, damage: 3, type: 1, health: 7, totalHealth: 10 },
      { seq: 2, damage: 0, type: 0, health: 7, totalHealth: 10 },
    ],
    missed: false,
  });
  assert.equal(log.localHitmarks(1).events.length, 1);
  for (let i = 0; i < 50; i++) log.apply(packet);
  assert.equal(log.localHitmarks(0).missed, true);
  log.apply(Buffer.concat([local, Buffer.from([0x10, 9, 1])]));
  assert.equal(log.localHitmarks(0).status, 'stale');
  assert.equal(log.localHitmarks(0).events.at(-1).seq, 102);
});

test('remote hitmarks are not attributed to the local character', async () => {
  const { PublicChatLog } = await import('../src/state/public-chat-log.ts');
  const log = new PublicChatLog();
  const added = bits([
    [0, 1],
    [0, 8],
    [42, 11],
    [0, 5],
    [0, 5],
    [0, 1],
    [0, 1],
    [2047, 11],
  ]);
  log.apply(added);
  const update = bits([
    [0, 1],
    [1, 8],
    [1, 1],
    [0, 2],
    [2047, 11],
  ]);
  log.apply(Buffer.concat([update, Buffer.from([0x10, 5, 1, 5, 10])]));
  assert.deepEqual(log.localHitmarks(0), { status: 'known', events: [], missed: false });
});
