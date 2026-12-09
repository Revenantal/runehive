import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeSpriteColors, decodeSpriteMask } from '../src/interface/sprite-mask.ts';

const g2 = (value) => [value >> 8, value & 255];
const frame = (x, y, width, height, encoding) => [x, y, ...g2(width), ...g2(height), encoding];
// The index table begins at offset 2; palette entry 1 is RGB zero and becomes opaque in Pix32.
const fixture = () => ({
  data: Uint8Array.from([0, 2, 1, 0, 0, 1, 1, 0, 1, 0]),
  index: Uint8Array.from([
    99,
    99,
    ...g2(5),
    ...g2(4),
    3,
    0,
    0,
    0,
    0x12,
    0x34,
    0x56,
    ...frame(1, 1, 2, 1, 0),
    ...frame(2, 1, 3, 2, 1),
  ]),
});

test('decodes indexed Pix32 frames in row and column order with original offsets', () => {
  const { data, index } = fixture();
  assert.deepEqual(decodeSpriteMask(data, index, 0), {
    originalWidth: 5,
    originalHeight: 4,
    offsetX: 1,
    offsetY: 1,
    width: 2,
    height: 1,
    pixels: Uint8Array.of(1, 0),
  });
  const selected = decodeSpriteMask(data, index, 1);
  assert.deepEqual(selected, {
    originalWidth: 5,
    originalHeight: 4,
    offsetX: 2,
    offsetY: 1,
    width: 3,
    height: 2,
    pixels: Uint8Array.of(0, 1, 1, 1, 0, 0),
  });
  selected.pixels[0] = 9;
  assert.equal(decodeSpriteMask(data, index, 1).pixels[0], 0);
  const coloured = data.slice();
  coloured[3] = 2;
  assert.deepEqual(decodeSpriteMask(coloured, index, 0).pixels, Uint8Array.of(1, 1));
  const transparentIndex = Uint8Array.from([...g2(1), ...g2(1), 1, ...frame(0, 0, 1, 1, 0)]);
  assert.deepEqual(
    decodeSpriteMask(Uint8Array.of(0, 0, 0), transparentIndex, 0).pixels,
    Uint8Array.of(0),
  );
});

test('retains client RGB values including the nontransparent black remapping', () => {
  const { data, index } = fixture();
  const colored = data.slice();
  colored[3] = 2;
  assert.deepEqual([...decodeSpriteColors(colored, index, 0).pixels], [1, 0x123456]);
  const second = data.slice();
  second[5] = 2;
  assert.deepEqual([...decodeSpriteColors(second, index, 1).pixels], [0, 1, 1, 0x123456, 0, 0]);
});

test('rejects truncation in either member and missing frames', () => {
  const { data, index } = fixture();
  for (let n = 0; n < data.length; n++)
    assert.throws(() => decodeSpriteMask(data.subarray(0, n), index, 1), /TRUNCATED/);
  for (let n = 0; n < index.length; n++)
    assert.throws(() => decodeSpriteMask(data, index.subarray(0, n), 1), /TRUNCATED/);
  assert.throws(() => decodeSpriteMask(data, index, 2), /TRUNCATED/);
});

test('rejects invalid palettes, unsupported formats, and inconsistent geometry', () => {
  const { data, index } = fixture();
  const invalidPalette = index.slice();
  invalidPalette[6] = 0;
  assert.throws(() => decodeSpriteMask(data, invalidPalette, 0), /INVALID_SPRITE_GEOMETRY/);
  const invalidPixel = data.slice();
  invalidPixel[2] = 3;
  assert.throws(() => decodeSpriteMask(invalidPixel, index, 1), /INVALID_SPRITE_PALETTE_INDEX/);
  const encoding = index.slice();
  encoding[19] = 2;
  assert.throws(() => decodeSpriteMask(data, encoding, 1), /UNSUPPORTED_SPRITE_ENCODING/);
  const outside = index.slice();
  outside[13] = 4;
  assert.throws(() => decodeSpriteMask(data, outside, 0), /INVALID_SPRITE_GEOMETRY/);
  const empty = index.slice();
  empty[15] = 0;
  empty[16] = 0;
  assert.throws(() => decodeSpriteMask(data, empty, 0), /INVALID_SPRITE_GEOMETRY/);
});

test('bounds requests, member sizes, and both original and cropped geometry', () => {
  const { data, index } = fixture();
  for (const request of [-1, 4096, 1.5, NaN])
    assert.throws(() => decodeSpriteMask(data, index, request), /INVALID_SPRITE_REQUEST/);
  assert.throws(
    () => decodeSpriteMask(new Uint8Array(8 * 1024 * 1024 + 1), index, 0),
    /INVALID_SPRITE_REQUEST/,
  );
  const huge = index.slice();
  huge.set([255, 255, 255, 255], 2);
  assert.throws(() => decodeSpriteMask(data, huge, 0), /INVALID_SPRITE_GEOMETRY/);
  const oversized = Uint8Array.from([...g2(1024), ...g2(1024), 1, ...frame(0, 0, 1025, 1024, 0)]);
  assert.throws(
    () => decodeSpriteMask(Uint8Array.of(0, 0), oversized, 0),
    /INVALID_SPRITE_GEOMETRY/,
  );
});
