import type { SpriteMask } from './sprite-mask.ts';

/** Integer raster bounds with exclusive right and bottom edges. */
export type RasterRectangle = Readonly<{
  left: number;
  top: number;
  right: number;
  bottom: number;
}>;

const MAX_PIXELS = 1024 * 1024;

/** Checks a raster rectangle without inferring a missing clipping region. */
function validRectangle(rectangle: RasterRectangle | null): rectangle is RasterRectangle {
  return (
    rectangle !== null &&
    typeof rectangle === 'object' &&
    Number.isSafeInteger(rectangle.left) &&
    Number.isSafeInteger(rectangle.top) &&
    Number.isSafeInteger(rectangle.right) &&
    Number.isSafeInteger(rectangle.bottom) &&
    rectangle.left <= rectangle.right &&
    rectangle.top <= rectangle.bottom
  );
}

/**
 * Checks an unmodified Pix32 plotSprite mask against a target in the supplied effective clip.
 * Unknown inputs fail closed; this alone says nothing about later painting or overall visibility.
 */
export function spritePaintOverlap(
  sprite: SpriteMask | null,
  origin: Readonly<{ x: number; y: number }> | null,
  clip: RasterRectangle | null,
  target: RasterRectangle | null,
): 'overlap' | 'clear' | 'unknown' {
  if (
    !sprite ||
    !origin ||
    !Number.isInteger(origin.x) ||
    !Number.isInteger(origin.y) ||
    origin.x < -2147483648 ||
    origin.x > 2147483647 ||
    origin.y < -2147483648 ||
    origin.y > 2147483647 ||
    !validRectangle(clip) ||
    !validRectangle(target) ||
    !Number.isSafeInteger(sprite.width) ||
    !Number.isSafeInteger(sprite.height) ||
    !Number.isSafeInteger(sprite.offsetX) ||
    !Number.isSafeInteger(sprite.offsetY) ||
    !Number.isSafeInteger(sprite.originalWidth) ||
    !Number.isSafeInteger(sprite.originalHeight) ||
    sprite.width <= 0 ||
    sprite.width > 65535 ||
    sprite.height <= 0 ||
    sprite.height > 65535 ||
    sprite.originalWidth <= 0 ||
    sprite.originalWidth > 65535 ||
    sprite.originalHeight <= 0 ||
    sprite.originalHeight > 65535 ||
    sprite.offsetX < 0 ||
    sprite.offsetX > 255 ||
    sprite.offsetY < 0 ||
    sprite.offsetY > 255 ||
    sprite.width * sprite.height > MAX_PIXELS ||
    sprite.originalWidth * sprite.originalHeight > MAX_PIXELS ||
    sprite.offsetX + sprite.width > sprite.originalWidth ||
    sprite.offsetY + sprite.height > sprite.originalHeight ||
    !(sprite.pixels instanceof Uint8Array) ||
    sprite.pixels.length !== sprite.width * sprite.height
  )
    return 'unknown';
  const left = origin.x + sprite.offsetX;
  const top = origin.y + sprite.offsetY;
  const right = left + sprite.width;
  const bottom = top + sprite.height;
  if (![left, top, right, bottom].every(Number.isSafeInteger)) return 'unknown';
  for (const pixel of sprite.pixels) if (pixel !== 0 && pixel !== 1) return 'unknown';
  const x0 = Math.max(left, clip.left, target.left);
  const y0 = Math.max(top, clip.top, target.top);
  const x1 = Math.min(right, clip.right, target.right);
  const y1 = Math.min(bottom, clip.bottom, target.bottom);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (sprite.pixels[(y - top) * sprite.width + x - left] === 1) return 'overlap';
    }
  }
  return 'clear';
}
