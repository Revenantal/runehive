import {
  assetFingerprint,
  fontData,
  fontIndex,
  scenarios,
  spriteData,
  spriteIndex,
} from './cases.mjs';
import { verifyPinnedClient } from './verify-pinned.mjs';

const pin = verifyPinnedClient();

// Pix32 imports JPEG support, which initializes a canvas even though these tests never decode JPEGs.
globalThis.document = { createElement: () => ({ getContext: () => ({}) }) };
const [{ default: Pix2D }, { default: Pix32 }, { default: PixFont }] = await Promise.all(
  ['Pix2D', 'Pix32', 'PixFont'].map(
    (name) =>
      import(new URL(`../../../../lostcity/webclient/src/graphics/${name}.ts`, import.meta.url)),
  ),
);
const spriteArchive = { read: (name) => (name === 'index.dat' ? spriteIndex : spriteData) };
const fontArchive = { read: (name) => (name === 'index.dat' ? fontIndex : fontData) };
const sprites = [0, 1, 2, 3].map((id) => Pix32.depack(spriteArchive, 'synthetic', id));
const font = PixFont.depack(fontArchive, 'synthetic', false);
const results = [];
for (const scenario of scenarios) {
  const pixels = new Int32Array(8 * 7).fill(0x223344);
  Pix2D.setPixels(pixels, 8, 7);
  for (const paint of scenario.paints) {
    Pix2D.setClipping(paint.clip.left, paint.clip.top, paint.clip.right, paint.clip.bottom);
    if (paint.kind === 'sprite') sprites[paint.variant].plotSprite(paint.x, paint.y);
    else if (paint.alignment === 'center')
      font.centreStringTag(paint.text, paint.x, paint.y, paint.color, paint.shadowed);
    else font.drawStringTag(paint.text, paint.x, paint.y, paint.color, paint.shadowed);
  }
  results.push({ name: scenario.name, pixels: [...pixels] });
}
process.stdout.write(
  `${JSON.stringify({ clientCommit: pin, assetFingerprint: assetFingerprint(), results }, null, 2)}\n`,
);
