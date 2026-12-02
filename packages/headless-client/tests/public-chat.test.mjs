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
