import assert from 'node:assert/strict';
import { test } from 'node:test';
import { textPaintOverlap } from '../src/interface/text-paint-overlap.ts';

const rect = (left, top, right, bottom) => ({ left, top, right, bottom });
const glyph = (width, height, offsetX, offsetY, advance, pixels) => ({
  width,
  height,
  offsetX,
  offsetY,
  advance,
  pixels: Uint8Array.from(pixels),
});
const fontFixture = () => {
  const glyphs = Array.from({ length: 256 }, () => glyph(0, 0, 0, 0, 0, []));
  glyphs[32] = glyph(0, 0, 0, 0, 2, []);
  glyphs[65] = glyph(3, 2, 1, 1, 4, [1, 0, 1, 0, 1, 0]);
  glyphs[66] = glyph(2, 3, 0, 0, 3, [0, 1, 1, 0, 0, 1]);
  return { height: 3, glyphs };
};

// Independent port of the pinned drawStringTag/plotLetter clipping for plain text.
const reference = (font, text, baseline, alignment, clip, shadowed) => {
  const pixels = new Uint8Array(20 * 20);
  let x = baseline.x;
  if (alignment === 'center')
    x -= Math.floor([...text].reduce((n, c) => n + font.glyphs[c.charCodeAt(0)].advance, 0) / 2);
  const y = baseline.y - font.height;
  for (const char of text) {
    const code = char.charCodeAt(0),
      g = font.glyphs[code];
    for (const shift of code === 32 ? [] : shadowed ? [1, 0] : [0]) {
      let left = x + g.offsetX + shift,
        top = y + g.offsetY + shift;
      let width = g.width,
        height = g.height,
        sourceX = 0,
        sourceY = 0;
      if (top < clip.top) {
        const cut = clip.top - top;
        height -= cut;
        top = clip.top;
        sourceY += cut;
      }
      if (top + height >= clip.bottom) height -= top + height + 1 - clip.bottom;
      if (left < clip.left) {
        const cut = clip.left - left;
        width -= cut;
        left = clip.left;
        sourceX += cut;
      }
      if (left + width >= clip.right) width -= left + width + 1 - clip.right;
      for (let dy = 0; dy < height; dy++)
        for (let dx = 0; dx < width; dx++)
          if (g.pixels[(sourceY + dy) * g.width + sourceX + dx])
            pixels[(top + dy) * 20 + left + dx] = 1;
    }
    x += g.advance;
  }
  return pixels;
};

test('models baseline offsets, spaces, centering and PixFont right/bottom clipping', () => {
  const font = fontFixture(),
    origin = { x: 3, y: 5 },
    all = rect(0, 0, 20, 20);
  assert.equal(
    textPaintOverlap(font, 'A', origin, 'left', false, all, rect(4, 3, 5, 4)),
    'overlap',
  );
  assert.equal(
    textPaintOverlap(font, 'A', origin, 'left', false, rect(0, 0, 5, 20), rect(4, 3, 5, 4)),
    'clear',
  );
  assert.equal(
    textPaintOverlap(font, 'A', origin, 'left', false, rect(0, 0, 20, 4), rect(4, 3, 5, 4)),
    'clear',
  );
  assert.equal(
    textPaintOverlap(font, ' A', origin, 'left', false, all, rect(6, 3, 7, 4)),
    'overlap',
  );
  assert.equal(
    textPaintOverlap(font, 'A', origin, 'center', false, all, rect(2, 3, 3, 4)),
    'overlap',
  );
  assert.equal(textPaintOverlap(font, ' ', origin, 'left', false, all, all), 'clear');
});

test('models shadow-only pixels and clips shadow passes independently', () => {
  const font = fontFixture(),
    origin = { x: 3, y: 5 },
    area = rect(0, 0, 20, 20);
  const shadowOnly = rect(7, 4, 8, 5);
  assert.equal(textPaintOverlap(font, 'A', origin, 'left', false, area, shadowOnly), 'clear');
  assert.equal(textPaintOverlap(font, 'A', origin, 'left', true, area, shadowOnly), 'overlap');
  assert.equal(
    textPaintOverlap(font, 'A', origin, 'left', true, rect(0, 0, 8, 20), shadowOnly),
    'clear',
  );
  assert.equal(
    textPaintOverlap(font, 'A', origin, 'left', true, rect(0, 0, 20, 5), shadowOnly),
    'clear',
  );
  assert.equal(textPaintOverlap(font, ' ', origin, 'left', true, area, area), 'clear');
  font.glyphs[65] = { ...font.glyphs[65], offsetY: 3 };
  const edge = { x: 0, y: 2147483647 };
  assert.equal(textPaintOverlap(font, 'A', edge, 'left', false, area, area), 'clear');
  assert.equal(textPaintOverlap(font, 'A', edge, 'left', true, area, area), 'unknown');
});

test('matches pinned plain text raster across clipping, placement and alignment', () => {
  const font = fontFixture();
  let seed = 17;
  const next = (limit) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % limit;
  };
  for (let i = 0; i < 1000; i++) {
    const text = ['A', 'AB', ' A', 'B A', ''][next(5)];
    const baseline = { x: next(17), y: next(16) };
    const alignment = next(2) ? 'left' : 'center';
    const cx = next(8),
      cy = next(8),
      tx = next(12),
      ty = next(12);
    const clip = rect(cx, cy, cx + next(9), cy + next(9));
    const target = rect(tx, ty, tx + next(7), ty + next(7));
    for (const shadowed of [false, true]) {
      const pixels = reference(font, text, baseline, alignment, clip, shadowed);
      let painted = false;
      for (let y = target.top; y < target.bottom; y++)
        for (let x = target.left; x < target.right; x++) painted ||= pixels[y * 20 + x] === 1;
      assert.equal(
        textPaintOverlap(font, text, baseline, alignment, shadowed, clip, target),
        painted ? 'overlap' : 'clear',
        `case ${i}, shadowed ${shadowed}`,
      );
    }
  }
});

test('withholds dynamic, tagged, multiline, non-ASCII and malformed inputs', () => {
  const font = fontFixture(),
    baseline = { x: 4, y: 6 },
    area = rect(0, 0, 20, 20);
  for (const text of ['@red@A', '%1', 'A\\nB', 'A\nB', 'é', 'A'.repeat(257)])
    assert.equal(textPaintOverlap(font, text, baseline, 'left', false, area, area), 'unknown');
  assert.equal(textPaintOverlap(font, 'A', baseline, 'left', null, area, area), 'unknown');
  assert.equal(textPaintOverlap(font, 'A', baseline, 'invalid', false, area, area), 'unknown');
  assert.equal(textPaintOverlap(font, 'A', baseline, 'left', false, null, area), 'unknown');
  assert.equal(
    textPaintOverlap(font, 'A', baseline, 'left', false, rect(3, 0, 2, 3), area),
    'unknown',
  );
  assert.equal(
    textPaintOverlap(font, 'A', { x: 2147483648, y: 0 }, 'left', false, area, area),
    'unknown',
  );
  assert.equal(
    textPaintOverlap({ ...font, height: 2 }, 'A', baseline, 'left', false, area, area),
    'unknown',
  );
  const corrupt = fontFixture();
  corrupt.glyphs[65].pixels[0] = 2;
  assert.equal(textPaintOverlap(corrupt, 'A', baseline, 'left', false, area, area), 'unknown');
  const invalid = fontFixture();
  invalid.glyphs[65] = { ...invalid.glyphs[65], advance: 99 };
  assert.equal(textPaintOverlap(invalid, 'A', baseline, 'left', false, area, area), 'unknown');
  const invalidLater = fontFixture();
  invalidLater.glyphs[66].pixels[0] = 3;
  assert.equal(
    textPaintOverlap(invalidLater, 'AB', baseline, 'left', false, area, area),
    'unknown',
  );
});

test('bounds per-glyph and repeated total mask work before deciding overlap', () => {
  const font = fontFixture(),
    area = rect(0, 0, 20, 20),
    baseline = { x: 0, y: 2 };
  const large = glyph(1024, 1024, 0, 0, 1024, new Uint8Array(1024 * 1024));
  large.pixels[0] = 1;
  font.glyphs[65] = large;
  font.height = 1024;
  assert.equal(textPaintOverlap(font, 'AAAAA', baseline, 'left', false, area, area), 'unknown');
  assert.equal(textPaintOverlap(font, 'AAA', baseline, 'left', true, area, area), 'unknown');
  font.glyphs[65] = { ...large, width: 65536, height: 1, pixels: new Uint8Array(65536) };
  font.height = 3;
  assert.equal(textPaintOverlap(font, 'A', baseline, 'left', false, area, area), 'unknown');
});
