import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeCountDialog } from '../src/protocol/intent.ts';

test('count-dialog response uses the ordinary client opcode and a big-endian signed integer', () => {
  assert.deepEqual([...encodeCountDialog({ nextInt: 7 }, 0x12345678)], [109, 18, 52, 86, 120]);
  assert.deepEqual([...encodeCountDialog({ nextInt: 0 }, 0x7fffffff)], [102, 127, 255, 255, 255]);
});

test('count-dialog response rejects invalid counts before consuming the opcode cipher', () => {
  for (const count of [0, -1, 1.5, 0x80000000, NaN, Infinity]) {
    let consumed = false;
    const cipher = {
      get nextInt() {
        consumed = true;
        return 0;
      },
    };
    assert.throws(() => encodeCountDialog(cipher, count), /INVALID_COUNT_DIALOG_VALUE/);
    assert.equal(consumed, false);
  }
});
