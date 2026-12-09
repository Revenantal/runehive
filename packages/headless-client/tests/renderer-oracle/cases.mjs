import { createHash } from 'node:crypto';

/** Synthetic indexed sprites, font and draw operations; none come from a game cache. */
const short = (n) => [n >> 8, n & 255];
const frame = (x, y, width, height, encoding = 0) => [
  x,
  y,
  ...short(width),
  ...short(height),
  encoding,
];
export const spriteData = Uint8Array.from([
  0,
  0,
  1,
  2,
  0,
  2,
  1,
  2,
  2,
  1,
  1,
  0,
  2,
  1,
  ...Array(12).fill(1),
  1,
  0,
  2,
  1,
  0,
  2,
]);
export const spriteIndex = Uint8Array.from([
  ...short(4),
  ...short(3),
  3,
  0,
  0,
  0,
  0x12,
  0x34,
  0x56,
  ...frame(1, 1, 3, 2),
  ...frame(1, 1, 3, 2),
  ...frame(0, 0, 4, 3),
  ...frame(1, 1, 3, 2, 1),
]);
const headers = [];
const glyphData = [];
for (let code = 0; code < 256; code++) {
  if (code === 65) {
    headers.push(0, 0, ...short(2), ...short(2), 0);
    glyphData.push(1, 0, 1, 1);
  } else if (code === 66) {
    headers.push(0, 0, ...short(1), ...short(2), 0);
    glyphData.push(1, 1);
  } else if (code === 105) {
    headers.push(0, 0, ...short(1), ...short(1), 0);
    glyphData.push(0);
  } else headers.push(0, 0, ...short(0), ...short(0), 0);
}
export const fontData = Uint8Array.from([0, 0, ...glyphData]);
export const fontIndex = Uint8Array.from([0, 0, 0, 0, 0, ...headers]);

/** Identifies the exact synthetic inputs, with an explicit length before every member. */
export function assetFingerprint(members = [spriteData, spriteIndex, fontData, fontIndex]) {
  const hash = createHash('sha256');
  for (const member of members) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(member.length);
    hash.update(length).update(member);
  }
  return hash.digest('hex');
}
const full = { left: 0, top: 0, right: 8, bottom: 7 };
const paintSprite = (variant, x, y, clip = full) => ({ kind: 'sprite', variant, x, y, clip });
const paintText = (x, y, shadowed, clip = full, alignment = 'left', text = 'A') => ({
  kind: 'text',
  text,
  x,
  y,
  shadowed,
  color: 0xff5500,
  clip,
  alignment,
});
export const scenarios = [
  { name: 'variant-0-shadow', paints: [paintSprite(0, 1, 1), paintText(1, 4, true)] },
  { name: 'variant-1-shadow', paints: [paintSprite(1, 1, 1), paintText(1, 4, true)] },
  {
    name: 'clip-edges',
    paints: [
      paintSprite(0, 1, 1, { left: 2, top: 2, right: 5, bottom: 4 }),
      paintText(1, 4, true, { left: 2, top: 2, right: 5, bottom: 4 }),
    ],
  },
  {
    name: 'negative-origin-and-centered',
    paints: [paintSprite(1, -2, -1), paintText(0, 2, false, full, 'center')],
  },
  {
    name: 'later-paint-covers-text',
    paints: [paintSprite(0, 1, 1), paintText(1, 4, true), paintSprite(1, 1, 1)],
  },
  {
    name: 'separate-overlapping-text',
    paints: [paintSprite(1, 1, 1), paintText(1, 4, true), paintText(2, 4, false)],
  },
  {
    name: 'fully-covering-later-sprite',
    paints: [paintSprite(0, 1, 1), paintText(1, 4, true), paintSprite(2, 1, 2)],
  },
  { name: 'fully-covering-no-text', paints: [paintSprite(0, 1, 1), paintSprite(2, 1, 2)] },
  { name: 'positive-overflow', paints: [paintSprite(1, 6, 5), paintText(7, 7, true)] },
  { name: 'column-sprite', paints: [paintSprite(3, 1, 1)] },
  {
    name: 'multi-character-space-shadow',
    paints: [paintSprite(3, 1, 1), paintText(0, 4, true, full, 'left', 'A B')],
  },
  {
    name: 'multi-character-space-centered',
    paints: [paintText(4, 4, true, full, 'center', 'A B')],
  },
];
