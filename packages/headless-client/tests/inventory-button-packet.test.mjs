import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeInventoryButton } from '../src/protocol/intent.ts';

test('encodes each component-defined item option with ordinary-client field order', () => {
  for (const [index, opcode] of [74, 82, 239, 179, 46].entries()) {
    let used = 0;
    const cipher = {
      get nextInt() {
        used++;
        return 11;
      },
    };
    const packet = encodeInventoryButton(cipher, 0x1234, 0x2345, 0x3456, index + 1);
    assert.deepEqual([...packet], [(opcode + 11) & 255, 0x12, 0x34, 0x23, 0x45, 0x34, 0x56]);
    assert.equal(used, 1);
  }
});

test('refuses invalid component actions before advancing the cipher', () => {
  let used = 0;
  const cipher = {
    get nextInt() {
      used++;
      return 11;
    },
  };
  for (const args of [
    [-1, 1, 1, 1],
    [1, -1, 1, 1],
    [1, 1, 65536, 1],
    [1, 1, 1, 0],
    [1, 1, 1, 6],
    [1, 1, 1, 1.5],
    [NaN, 1, 1, 1],
  ])
    assert.throws(() => encodeInventoryButton(cipher, ...args), /INVALID_INVENTORY_BUTTON/);
  assert.equal(used, 0);
});
