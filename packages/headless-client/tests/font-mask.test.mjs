import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeFontMask } from '../src/interface/font-mask.ts';

const g2 = (n) => [n >> 8, n & 255];
const glyph = (width, height, order, bytes, x = 77, y = 3) => ({
  header: [x, y, ...g2(width), ...g2(height), order],
  bytes,
});
const fixture = (overrides = new Map()) => {
  const entries = Array.from(
    { length: 256 },
    (_, code) => overrides.get(code) ?? glyph(0, 0, 0, []),
  );
  return {
    data: Uint8Array.from([0, 2, ...entries.flatMap((entry) => entry.bytes)]),
    index: Uint8Array.from([
      0,
      0,
      0,
      0,
      0,
      0, // data pointer 2 plus four-byte skip
      2,
      10,
      20,
      30, // palette count and skipped RGB
      ...entries.flatMap((entry) => entry.header),
    ]),
  };
};

test('decodes row and column glyph masks with exact client metrics', () => {
  const { data, index } = fixture(
    new Map([
      [65, glyph(3, 2, 0, [0, 1, 255, 0, 1, 0], 77, 4)],
      [66, glyph(2, 2, 1, [1, 0, 0, 1])],
      [67, glyph(0, 1, 0, [])],
      [73, glyph(3, 1, 0, [1, 1, 1])],
      [105, glyph(2, 1, 0, [1, 1])],
      [200, glyph(1, 9, 0, Array(9).fill(1))],
    ]),
  );
  const font = decodeFontMask(data, index, false);
  assert.equal(font.glyphs.length, 256);
  assert.equal(font.height, 2);
  assert.deepEqual(font.glyphs[65], {
    width: 3,
    height: 2,
    offsetX: 0,
    offsetY: 4,
    advance: 3,
    pixels: Uint8Array.of(0, 1, 1, 0, 1, 0),
  });
  assert.deepEqual(font.glyphs[66], {
    width: 2,
    height: 2,
    offsetX: 1,
    offsetY: 3,
    advance: 4,
    pixels: Uint8Array.of(1, 0, 0, 1),
  });
  assert.equal(font.glyphs[67].advance, 2);
  assert.equal(font.glyphs[67].offsetX, 1);
  assert.equal(font.glyphs[0].advance, 0);
  assert.equal(font.glyphs[32].advance, 4);
  assert.equal(decodeFontMask(data, index, true).glyphs[32].advance, 5);
  font.glyphs[65].pixels[0] = 1;
  assert.equal(decodeFontMask(data, index, false).glyphs[65].pixels[0], 0);
});

test('reorders asymmetric column-major glyphs into row-major masks', () => {
  const { data, index } = fixture(new Map([[65, glyph(3, 2, 1, [1, 0, 0, 1, 1, 1])]]));
  assert.deepEqual(
    decodeFontMask(data, index, false).glyphs[65].pixels,
    Uint8Array.of(1, 0, 1, 0, 1, 1),
  );
});

test('uses signed glyph bytes in spacing even when every nonzero value paints', () => {
  const { data, index } = fixture(new Map([[65, glyph(1, 1, 0, [255])]]));
  const glyph65 = decodeFontMask(data, index, false).glyphs[65];
  assert.deepEqual([...glyph65.pixels], [1]);
  assert.equal(glyph65.offsetX, 0);
  assert.equal(glyph65.advance, 1);
});

test('matches the one-seventh edge spacing threshold and accepts a zero-length palette', () => {
  const { data, index } = fixture(new Map([[65, glyph(1, 7, 0, [1, 1, 0, 0, 0, 0, 0])]]));
  const noPalette = Uint8Array.from([...index.subarray(0, 6), 0, ...index.subarray(10)]);
  const font = decodeFontMask(data, noPalette, false);
  assert.equal(font.height, 7);
  assert.equal(font.glyphs[65].offsetX, 0);
  assert.equal(font.glyphs[65].advance, 1);
});

test('rejects truncation, unsupported encoding and invalid requests', () => {
  const { data, index } = fixture(new Map([[65, glyph(1, 1, 0, [1])]]));
  for (let n = 0; n < data.length; n++)
    assert.throws(() => decodeFontMask(data.subarray(0, n), index, false), /TRUNCATED_FONT/);
  for (let n = 0; n < index.length; n++)
    assert.throws(() => decodeFontMask(data, index.subarray(0, n), false), /TRUNCATED_FONT/);
  const bad = index.slice();
  bad[10 + 65 * 7 + 6] = 2;
  assert.throws(() => decodeFontMask(data, bad, false), /UNSUPPORTED_FONT_ENCODING/);
  assert.throws(() => decodeFontMask(data, index, 0), /INVALID_FONT_REQUEST/);
  assert.throws(
    () => decodeFontMask(new Uint8Array(8 * 1024 * 1024 + 1), index, false),
    /INVALID_FONT_REQUEST/,
  );
  const badPointer = data.slice();
  badPointer[0] = 255;
  badPointer[1] = 255;
  assert.throws(() => decodeFontMask(badPointer, index, false), /TRUNCATED_FONT/);
});

test('rejects individual glyph and accumulated pixel limit overflow', () => {
  const huge = fixture(new Map([[0, glyph(65535, 65535, 0, [])]]));
  assert.throws(() => decodeFontMask(huge.data, huge.index, false), /FONT_TOO_LARGE/);
  const largeGlyph = glyph(1024, 1024, 0, []);
  const large = fixture(new Map(Array.from({ length: 5 }, (_, code) => [code, largeGlyph])));
  const data = new Uint8Array(2 + 4 * 1024 * 1024);
  data.set(large.data.subarray(0, 2));
  assert.throws(() => decodeFontMask(data, large.index, false), /FONT_TOO_LARGE/);
});
