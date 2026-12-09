import type { FontMask } from './font-mask.ts';
import type { SpriteColors, SpriteMask } from './sprite-mask.ts';
import { spritePaintOverlap } from './sprite-paint-overlap.ts';
import type { RasterRectangle } from './sprite-paint-overlap.ts';
import { textPaintOverlap } from './text-paint-overlap.ts';

type Point = Readonly<{ x: number; y: number }>;
/** A caller-established draw operation; neither an interface tree nor a visibility claim. */
export type StaticUiPaint =
  | Readonly<{ kind: 'sprite'; sprite: SpriteColors; origin: Point; clip: RasterRectangle }>
  | Readonly<{
      kind: 'text';
      font: FontMask;
      text: string;
      baseline: Point;
      alignment: 'left' | 'center';
      shadowed: boolean;
      color: number;
      clip: RasterRectangle;
    }>;

const MAX_PIXELS = 512 * 512;
const MAX_PAINTS = 64;
const MAX_WORK = 4 * 1024 * 1024;

/** An effective clip must be explicitly supplied and contained by the target raster. */
function validClip(clip: RasterRectangle, width: number, height: number): boolean {
  return (
    !!clip &&
    [clip.left, clip.top, clip.right, clip.bottom].every(Number.isInteger) &&
    clip.left >= 0 &&
    clip.top >= 0 &&
    clip.left <= clip.right &&
    clip.top <= clip.bottom &&
    clip.right <= width &&
    clip.bottom <= height
  );
}

/**
 * Composes explicitly supplied static Pix32 and plain PixFont draws over a known RGB raster.
 * The caller establishes paint order and effective clips; null means unsupported or invalid input.
 * This host-only raster is not an interface observation, label association, or visibility witness.
 */
export function composeStaticUi(
  width: number,
  height: number,
  background: Uint32Array,
  paints: readonly StaticUiPaint[],
): Uint32Array | null {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width * height > MAX_PIXELS ||
    !(background instanceof Uint32Array) ||
    background.length !== width * height ||
    !Array.isArray(paints) ||
    paints.length > MAX_PAINTS
  )
    return null;
  for (const pixel of background) if (pixel > 0xffffff) return null;
  const target = { left: 0, top: 0, right: width, bottom: height };
  const output = background.slice();
  let work = 0;
  for (const paint of paints) {
    if (!paint || !validClip(paint.clip, width, height)) return null;
    if (paint.kind === 'sprite') {
      const sprite = paint.sprite;
      if (!sprite || !(sprite.pixels instanceof Uint32Array)) return null;
      work += sprite.pixels.length;
      if (work > MAX_WORK) return null;
      for (const pixel of sprite.pixels) if (pixel > 0xffffff) return null;
      const mask: SpriteMask = {
        ...sprite,
        pixels: Uint8Array.from(sprite.pixels, (color) => (color === 0 ? 0 : 1)),
      };
      if (spritePaintOverlap(mask, paint.origin, paint.clip, target) === 'unknown') return null;
      const left = paint.origin.x + sprite.offsetX;
      const top = paint.origin.y + sprite.offsetY;
      const x0 = Math.max(left, paint.clip.left);
      const y0 = Math.max(top, paint.clip.top);
      const x1 = Math.min(left + sprite.width, paint.clip.right);
      const y1 = Math.min(top + sprite.height, paint.clip.bottom);
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          const color = sprite.pixels[(y - top) * sprite.width + x - left] ?? 0;
          if (color !== 0) output[y * width + x] = color;
        }
    } else if (paint.kind === 'text') {
      if (!Number.isInteger(paint.color) || paint.color < 0 || paint.color > 0xffffff) return null;
      if (
        textPaintOverlap(
          paint.font,
          paint.text,
          paint.baseline,
          paint.alignment,
          paint.shadowed,
          paint.clip,
          target,
        ) === 'unknown'
      )
        return null;
      let x = paint.baseline.x;
      if (paint.alignment === 'center')
        x -= Math.floor(
          [...paint.text].reduce(
            (total, character) =>
              total + (paint.font.glyphs[character.charCodeAt(0)]?.advance ?? 0),
            0,
          ) / 2,
        );
      const top = paint.baseline.y - paint.font.height;
      for (const character of paint.text) {
        const code = character.charCodeAt(0);
        const glyph = paint.font.glyphs[code];
        if (!glyph) return null;
        if (code !== 32) {
          work += glyph.width * glyph.height * (paint.shadowed ? 2 : 1);
          if (work > MAX_WORK) return null;
          for (const shift of paint.shadowed ? [1, 0] : [0]) {
            const left = x + glyph.offsetX + shift;
            const y = top + glyph.offsetY + shift;
            const x0 = Math.max(left, paint.clip.left);
            const y0 = Math.max(y, paint.clip.top);
            const x1 = Math.min(left + glyph.width, paint.clip.right - 1);
            const y1 = Math.min(y + glyph.height, paint.clip.bottom - 1);
            for (let py = y0; py < y1; py++)
              for (let px = x0; px < x1; px++)
                if (glyph.pixels[(py - y) * glyph.width + px - left] === 1)
                  output[py * width + px] = shift === 1 ? 0 : paint.color;
          }
        }
        x += glyph.advance;
      }
    } else return null;
  }
  return output;
}
