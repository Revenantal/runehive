import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createControlFrameDecoder,
  encodeControlFrame,
} from '../../tools/bot-service/control-framing.mjs';

test('control frames preserve fragmented UTF-8 and multiple messages in order', () => {
  const decoder = createControlFrameDecoder();
  const bytes = Buffer.concat([
    encodeControlFrame({ kind: 'status', label: 'café' }),
    encodeControlFrame({ kind: 'list' }),
  ]);
  const messages = [];
  for (const byte of bytes) messages.push(...decoder.push(Buffer.from([byte])));
  assert.deepEqual(messages, [{ kind: 'status', label: 'café' }, { kind: 'list' }]);
  decoder.end();
});

test('malformed JSON and invalid UTF-8 fail permanently without revealing input', () => {
  for (const bytes of [Buffer.from('{private-value}\n'), Buffer.from([0xff, 10])]) {
    const decoder = createControlFrameDecoder();
    assert.throws(() => decoder.push(bytes), { message: 'INVALID_CONTROL_FRAME' });
    assert.throws(() => decoder.push(Buffer.from('{}\n')), { message: 'CONTROL_STREAM_FAILED' });
  }
});

test('rejects oversized, unfinished and non-byte input', () => {
  const oversized = createControlFrameDecoder();
  assert.throws(() => oversized.push(Buffer.alloc(16385, 97)), {
    message: 'CONTROL_FRAME_TOO_LARGE',
  });
  assert.throws(() => encodeControlFrame({ value: 'a'.repeat(16385) }), {
    message: 'CONTROL_FRAME_TOO_LARGE',
  });
  const unfinished = createControlFrameDecoder();
  unfinished.push(Buffer.from('{'));
  assert.throws(() => unfinished.end(), { message: 'INCOMPLETE_CONTROL_FRAME' });
  assert.throws(() => createControlFrameDecoder().push('not bytes'), {
    message: 'INVALID_CONTROL_CHUNK',
  });
});

test('accepts a frame exactly at the byte limit', () => {
  const value = { value: 'a'.repeat(16372) };
  const encoded = encodeControlFrame(value);
  assert.equal(encoded.length, 16385);
  assert.deepEqual(createControlFrameDecoder().push(encoded), [value]);
});
