import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spritePaintOverlap } from '../src/interface/sprite-paint-overlap.ts';

const rect = (left, top, right, bottom) => ({ left, top, right, bottom });
const mask = (width, height, offsetX, offsetY, pixels) => ({
  originalWidth: width + offsetX,
  originalHeight: height + offsetY,
  width,
  height,
  offsetX,
  offsetY,
  pixels: Uint8Array.from(pixels),
});

test('recognizes only painted pixels inside both the target and effective clip', () => {
  const sprite = mask(3, 2, 2, 1, [0, 1, 0, 1, 0, 0]);
  const origin = { x: 10, y: 20 };
  const clip = rect(0, 0, 100, 100);
  assert.equal(spritePaintOverlap(sprite, origin, clip, rect(12, 21, 13, 22)), 'clear');
  assert.equal(spritePaintOverlap(sprite, origin, clip, rect(13, 21, 14, 22)), 'overlap');
  assert.equal(
    spritePaintOverlap(sprite, origin, rect(0, 0, 13, 100), rect(13, 21, 14, 22)),
    'clear',
  );
  assert.equal(spritePaintOverlap(sprite, origin, clip, rect(12, 22, 13, 23)), 'overlap');
  assert.equal(spritePaintOverlap(sprite, origin, clip, rect(12, 22, 12, 23)), 'clear');
});

test('matches a pixel-by-pixel reference raster over varied clipping and offsets', () => {
  let random = 11;
  const next = (limit) => {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    return random % limit;
  };
  for (let iteration = 0; iteration < 1000; iteration++) {
    const width = next(5) + 1;
    const height = next(5) + 1;
    const sprite = mask(
      width,
      height,
      next(3),
      next(3),
      Array.from({ length: width * height }, () => (next(3) === 0 ? 1 : 0)),
    );
    const origin = { x: next(15) - 5, y: next(15) - 5 };
    const x = next(10),
      y = next(10),
      tx = next(10),
      ty = next(10);
    const clip = rect(x, y, x + next(6), y + next(6));
    const target = rect(tx, ty, tx + next(6), ty + next(6));
    const raster = new Uint8Array(20 * 20);
    for (let sy = 0; sy < sprite.height; sy++) {
      for (let sx = 0; sx < sprite.width; sx++) {
        const px = origin.x + sprite.offsetX + sx;
        const py = origin.y + sprite.offsetY + sy;
        if (
          px >= 0 &&
          py >= 0 &&
          px < 20 &&
          py < 20 &&
          px >= clip.left &&
          px < clip.right &&
          py >= clip.top &&
          py < clip.bottom &&
          sprite.pixels[sy * width + sx]
        )
          raster[py * 20 + px] = 1;
      }
    }
    let painted = false;
    for (let py = target.top; py < target.bottom; py++)
      for (let px = target.left; px < target.right; px++) painted ||= raster[py * 20 + px] === 1;
    assert.equal(
      spritePaintOverlap(sprite, origin, clip, target),
      painted ? 'overlap' : 'clear',
      `case ${iteration}`,
    );
  }
});

test('refuses missing, malformed, oversized and unsupported coordinate inputs', () => {
  const sprite = mask(1, 1, 0, 0, [1]);
  const origin = { x: 0, y: 0 };
  const area = rect(0, 0, 1, 1);
  assert.equal(spritePaintOverlap(null, origin, area, area), 'unknown');
  assert.equal(spritePaintOverlap(sprite, origin, null, area), 'unknown');
  assert.equal(spritePaintOverlap(sprite, origin, area, rect(2, 0, 1, 1)), 'unknown');
  assert.equal(spritePaintOverlap(sprite, { x: 2147483648, y: 0 }, area, area), 'unknown');
  assert.equal(
    spritePaintOverlap({ ...sprite, pixels: Uint8Array.of(2) }, origin, area, area),
    'unknown',
  );
  assert.equal(
    spritePaintOverlap({ ...sprite, pixels: Uint8Array.of() }, origin, area, area),
    'unknown',
  );
  assert.equal(spritePaintOverlap({ ...sprite, originalWidth: 0 }, origin, area, area), 'unknown');
  assert.equal(spritePaintOverlap({ ...sprite, width: 1048577 }, origin, area, area), 'unknown');
  assert.equal(spritePaintOverlap({ ...sprite, offsetY: -1 }, origin, area, area), 'unknown');
});

test('enforces Pix32 unsigned byte offsets and unsigned short dimensions', () => {
  const area = rect(0, 0, 1, 1);
  const origin = { x: 0, y: 0 };
  assert.equal(spritePaintOverlap(mask(1, 1, 255, 255, [1]), origin, area, area), 'clear');
  assert.equal(spritePaintOverlap(mask(1, 1, 256, 0, [1]), origin, area, area), 'unknown');
  assert.equal(spritePaintOverlap(mask(1, 1, 0, 256, [1]), origin, area, area), 'unknown');
  const wide = mask(65535, 1, 0, 0, new Uint8Array(65535));
  assert.equal(spritePaintOverlap(wide, origin, area, area), 'clear');
  assert.equal(
    spritePaintOverlap({ ...wide, originalWidth: 65536 }, origin, area, area),
    'unknown',
  );
  assert.equal(
    spritePaintOverlap(
      { ...wide, width: 65536, originalWidth: 65536, pixels: new Uint8Array(65536) },
      origin,
      area,
      area,
    ),
    'unknown',
  );
  const tall = mask(1, 65535, 0, 0, new Uint8Array(65535));
  assert.equal(spritePaintOverlap(tall, origin, area, area), 'clear');
  assert.equal(
    spritePaintOverlap({ ...tall, originalHeight: 65536 }, origin, area, area),
    'unknown',
  );
  assert.equal(
    spritePaintOverlap(
      { ...tall, height: 65536, originalHeight: 65536, pixels: new Uint8Array(65536) },
      origin,
      area,
      area,
    ),
    'unknown',
  );
});
