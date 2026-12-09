import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeFontMask } from '../src/interface/font-mask.ts';
import { decodeSpriteColors, decodeSpriteMask } from '../src/interface/sprite-mask.ts';
import { composeStaticUi } from '../src/interface/static-ui-composite.ts';

const short = (n) => [n >> 8, n & 255];
const clip = (left, top, right, bottom) => ({ left, top, right, bottom });
const spriteFixture = () => ({
  data: Uint8Array.from([0, 0, 1, 0, 2, 2, 1, 0]),
  index: Uint8Array.from([
    ...short(3),
    ...short(2),
    3,
    0,
    0,
    0,
    0x12,
    0x34,
    0x56,
    0,
    0,
    ...short(3),
    ...short(2),
    0,
  ]),
});
const fontFixture = () => {
  const headers = [];
  const bytes = [];
  for (let code = 0; code < 256; code++) {
    if (code === 65) {
      headers.push(0, 0, ...short(2), ...short(2), 0);
      bytes.push(1, 0, 1, 1);
    } else headers.push(0, 0, ...short(0), ...short(0), 0);
  }
  return decodeFontMask(
    Uint8Array.from([0, 0, ...bytes]),
    Uint8Array.from([0, 0, 0, 0, 0, ...headers]),
    false,
  );
};

test('decoded sprite colors and text compose in pinned draw order with black shadow', () => {
  const { data, index } = spriteFixture();
  const sprite = decodeSpriteColors(data, index, 0);
  assert.deepEqual([...sprite.pixels], [1, 0, 0x123456, 0x123456, 1, 0]);
  assert.deepEqual([...decodeSpriteMask(data, index, 0).pixels], [1, 0, 1, 1, 1, 0]);
  const background = new Uint32Array(25).fill(0xabcdef);
  const output = composeStaticUi(5, 5, background, [
    { kind: 'sprite', sprite, origin: { x: 1, y: 1 }, clip: clip(0, 0, 5, 5) },
    {
      kind: 'text',
      font: fontFixture(),
      text: 'A',
      baseline: { x: 0, y: 3 },
      alignment: 'left',
      shadowed: true,
      color: 0xff0000,
      clip: clip(0, 0, 5, 5),
    },
  ]);
  assert.deepEqual(
    [...output],
    [
      0xabcdef, 0xabcdef, 0xabcdef, 0xabcdef, 0xabcdef, 0xabcdef, 0xff0000, 0xabcdef, 0x123456,
      0xabcdef, 0xabcdef, 0xff0000, 0xff0000, 0xabcdef, 0xabcdef, 0xabcdef, 0xabcdef, 0, 0,
      0xabcdef, 0xabcdef, 0xabcdef, 0xabcdef, 0xabcdef, 0xabcdef,
    ],
  );
  assert.ok([...background].every((pixel) => pixel === 0xabcdef));
});

test('respects explicit clips and later transparent and opaque sprites', () => {
  const { data, index } = spriteFixture();
  const sprite = decodeSpriteColors(data, index, 0);
  const full = clip(0, 0, 3, 2);
  const output = composeStaticUi(3, 2, new Uint32Array(6).fill(9), [
    { kind: 'sprite', sprite, origin: { x: 0, y: 0 }, clip: clip(1, 0, 3, 2) },
    { kind: 'sprite', sprite, origin: { x: 0, y: 0 }, clip: full },
  ]);
  assert.deepEqual([...output], [1, 9, 0x123456, 0x123456, 1, 9]);
  const clipped = composeStaticUi(3, 2, new Uint32Array(6).fill(9), [
    { kind: 'sprite', sprite, origin: { x: 0, y: 0 }, clip: clip(1, 0, 3, 2) },
  ]);
  assert.deepEqual([...clipped], [9, 9, 0x123456, 9, 1, 9]);
});

test('matches a separate pinned-client raster port across colors, clips and variants', () => {
  const { data, index } = spriteFixture();
  const variants = [
    decodeSpriteColors(data, index, 0),
    decodeSpriteColors(Uint8Array.from([0, 0, 2, 1, 0, 0, 2, 1]), index, 0),
  ];
  const font = fontFixture();
  const width = 8;
  const height = 7;
  let seed = 19;
  const next = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % n;
  };
  for (let run = 0; run < 150; run++) {
    const sprite = variants[run % 2];
    const spriteX = next(7) - 2;
    const spriteY = next(6) - 2;
    const bounds = clip(next(3), next(2), width - next(3), height - next(2));
    const baseline = { x: next(8) - 2, y: next(6) + 1 };
    const centered = !!next(2);
    const shadowed = !!next(2);
    const expected = new Uint32Array(width * height).fill(0x223344);
    // Independent literal raster port: Pix32 uses exclusive clipping; PixFont clips the final row/column.
    for (let y = 0; y < sprite.height; y++)
      for (let x = 0; x < sprite.width; x++) {
        const px = spriteX + sprite.offsetX + x,
          py = spriteY + sprite.offsetY + y;
        const color = sprite.pixels[y * sprite.width + x];
        if (
          color &&
          px >= bounds.left &&
          px < bounds.right &&
          py >= bounds.top &&
          py < bounds.bottom
        )
          expected[py * width + px] = color;
      }
    const glyph = font.glyphs[65];
    const textX = baseline.x - (centered ? Math.floor(glyph.advance / 2) : 0);
    for (const shift of shadowed ? [1, 0] : [0])
      for (let y = 0; y < glyph.height; y++)
        for (let x = 0; x < glyph.width; x++) {
          const px = textX + glyph.offsetX + shift + x;
          const py = baseline.y - font.height + glyph.offsetY + shift + y;
          if (
            glyph.pixels[y * glyph.width + x] &&
            px >= bounds.left &&
            px < bounds.right - 1 &&
            py >= bounds.top &&
            py < bounds.bottom - 1
          )
            expected[py * width + px] = shift ? 0 : 0xff8800;
        }
    const actual = composeStaticUi(width, height, new Uint32Array(width * height).fill(0x223344), [
      { kind: 'sprite', sprite, origin: { x: spriteX, y: spriteY }, clip: bounds },
      {
        kind: 'text',
        font,
        text: 'A',
        baseline,
        alignment: centered ? 'center' : 'left',
        shadowed,
        color: 0xff8800,
        clip: bounds,
      },
    ]);
    assert.deepEqual(actual, expected, `fixture ${run}`);
  }
});

test('rejects unsupported text, malformed paint, invalid clips and unknown backgrounds', () => {
  const font = fontFixture();
  const base = new Uint32Array(16);
  const text = {
    kind: 'text',
    font,
    text: 'A',
    baseline: { x: 0, y: 2 },
    alignment: 'left',
    shadowed: false,
    color: 0xffffff,
    clip: clip(0, 0, 4, 4),
  };
  for (const paint of [
    { ...text, text: '@red@A' },
    { ...text, text: '%1' },
    { ...text, clip: clip(-1, 0, 4, 4) },
    { ...text, color: 0x1000000 },
    { kind: 'unknown', clip: clip(0, 0, 4, 4) },
  ])
    assert.equal(composeStaticUi(4, 4, base, [paint]), null);
  assert.equal(composeStaticUi(4, 4, new Uint32Array(15), []), null);
  const invalid = base.slice();
  invalid[0] = 0xff000000;
  assert.equal(composeStaticUi(4, 4, invalid, []), null);
  assert.equal(composeStaticUi(513, 513, new Uint32Array(513 * 513), []), null);
  assert.equal(composeStaticUi(4, 4, base, Array(65).fill(text)), null);
});
