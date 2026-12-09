import type { FontGlyph, FontMask } from './font-mask.ts';
import type { RasterRectangle } from './sprite-paint-overlap.ts';

const MAX_TEXT_LENGTH = 256;
const MAX_PAINT_PIXELS = 4 * 1024 * 1024;
const MAX_GLYPH_PIXELS = 1024 * 1024;

/** Checks coordinates the pinned client's integer raster can represent without coercion. */
function integerCoordinate(value: number): boolean {
  return Number.isInteger(value) && value >= -2147483648 && value <= 2147483647;
}

/** Checks complete integer raster bounds without guessing a missing clip. */
function validRectangle(rectangle: RasterRectangle | null): rectangle is RasterRectangle {
  return (
    rectangle !== null &&
    typeof rectangle === 'object' &&
    integerCoordinate(rectangle.left) &&
    integerCoordinate(rectangle.top) &&
    integerCoordinate(rectangle.right) &&
    integerCoordinate(rectangle.bottom) &&
    rectangle.left <= rectangle.right &&
    rectangle.top <= rectangle.bottom
  );
}

/** Checks the bounded geometry and binary pixels of one already decoded glyph. */
function validGlyph(glyph: FontGlyph | undefined, isSpace: boolean): glyph is FontGlyph {
  if (
    !glyph ||
    !Number.isInteger(glyph.width) ||
    glyph.width < 0 ||
    glyph.width > 65535 ||
    !Number.isInteger(glyph.height) ||
    glyph.height < 0 ||
    glyph.height > 65535 ||
    glyph.width * glyph.height > MAX_GLYPH_PIXELS ||
    (glyph.offsetX !== 0 && glyph.offsetX !== 1) ||
    !Number.isInteger(glyph.offsetY) ||
    glyph.offsetY < 0 ||
    glyph.offsetY > 255 ||
    !Number.isInteger(glyph.advance) ||
    glyph.advance < 0 ||
    glyph.advance > 65537 ||
    (!isSpace &&
      (glyph.advance < glyph.width + glyph.offsetX ||
        glyph.advance > glyph.width + glyph.offsetX + 1)) ||
    !(glyph.pixels instanceof Uint8Array) ||
    glyph.pixels.length !== glyph.width * glyph.height
  )
    return false;
  for (const pixel of glyph.pixels) if (pixel !== 0 && pixel !== 1) return false;
  return true;
}

/**
 * Tests one caller-established static interface text line using a decoded PixFont.
 * The supplied effective clip must be current; unsupported text or uncertain data returns unknown.
 */
export function textPaintOverlap(
  font: FontMask | null,
  staticText: string | null,
  baseline: Readonly<{ x: number; y: number }> | null,
  alignment: 'left' | 'center',
  shadowed: boolean,
  clip: RasterRectangle | null,
  target: RasterRectangle | null,
): 'overlap' | 'clear' | 'unknown' {
  if (
    !font ||
    !Array.isArray(font.glyphs) ||
    font.glyphs.length !== 256 ||
    !Number.isInteger(font.height) ||
    font.height < 0 ||
    font.height > 65535 ||
    typeof staticText !== 'string' ||
    staticText.length > MAX_TEXT_LENGTH ||
    !/^[\x20-\x7e]*$/.test(staticText) ||
    /[@%\\]/.test(staticText) ||
    !baseline ||
    !integerCoordinate(baseline.x) ||
    !integerCoordinate(baseline.y) ||
    (alignment !== 'left' && alignment !== 'center') ||
    typeof shadowed !== 'boolean' ||
    !validRectangle(clip) ||
    !validRectangle(target) ||
    clip.left < 0 ||
    clip.top < 0 ||
    clip.right > 65535 ||
    clip.bottom > 65535
  )
    return 'unknown';
  let maximumHeight = 0;
  for (let code = 0; code < 128; code++) {
    const height = font.glyphs[code]?.height;
    if (height === undefined || !Number.isInteger(height) || height < 0 || height > 65535)
      return 'unknown';
    maximumHeight = Math.max(maximumHeight, height);
  }
  if (font.height !== maximumHeight) return 'unknown';
  let totalAdvance = 0;
  let work = 0;
  const validated = new Set<number>();
  for (const char of staticText) {
    const code = char.charCodeAt(0);
    const glyph = font.glyphs[code];
    if (!glyph) return 'unknown';
    if (!validated.has(code)) {
      if (!validGlyph(glyph, code === 32)) return 'unknown';
      validated.add(code);
    }
    totalAdvance += glyph.advance;
    if (code !== 32) work += glyph.width * glyph.height * (shadowed ? 2 : 1);
    if (work > MAX_PAINT_PIXELS) return 'unknown';
  }
  let x = baseline.x - (alignment === 'center' ? Math.floor(totalAdvance / 2) : 0);
  const top = baseline.y - font.height;
  if (!integerCoordinate(x) || !integerCoordinate(top)) return 'unknown';
  // Validate every glyph origin before returning a result, including after an earlier overlap.
  for (const char of staticText) {
    const glyph = font.glyphs[char.charCodeAt(0)];
    if (
      !glyph ||
      !integerCoordinate(x + glyph.offsetX) ||
      !integerCoordinate(top + glyph.offsetY) ||
      (shadowed &&
        (!integerCoordinate(x + glyph.offsetX + 1) || !integerCoordinate(top + glyph.offsetY + 1)))
    )
      return 'unknown';
    x += glyph.advance;
    if (!integerCoordinate(x)) return 'unknown';
  }
  x = baseline.x - (alignment === 'center' ? Math.floor(totalAdvance / 2) : 0);
  for (const char of staticText) {
    const code = char.charCodeAt(0);
    const glyph = font.glyphs[code];
    if (!glyph) return 'unknown';
    for (const shift of shadowed ? [1, 0] : [0]) {
      const left = x + glyph.offsetX + shift;
      const y = top + glyph.offsetY + shift;
      const x0 = Math.max(left, clip.left, target.left);
      const y0 = Math.max(y, clip.top, target.top);
      // PixFont.plotLetter excludes the final row and column at the clip maximum.
      const x1 = Math.min(left + glyph.width, clip.right - 1, target.right);
      const y1 = Math.min(y + glyph.height, clip.bottom - 1, target.bottom);
      if (code !== 32 && x0 < x1 && y0 < y1) {
        for (let py = y0; py < y1; py++)
          for (let px = x0; px < x1; px++)
            if (glyph.pixels[(py - y) * glyph.width + px - left] === 1) return 'overlap';
      }
    }
    x += glyph.advance;
  }
  return 'clear';
}
