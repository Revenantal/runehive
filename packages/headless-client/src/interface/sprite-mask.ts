/** The Pix32-depacked sprite rectangle and row-major plotSprite opacity, relative to its origin. */
export type SpriteMask = Readonly<{
  originalWidth: number;
  originalHeight: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  /** One byte per pixel: 0 is transparent, 1 paints; the returned buffer is caller-owned. */
  pixels: Uint8Array;
}>;

const MAX_MEMBER_BYTES = 8 * 1024 * 1024;
const MAX_PIXELS = 1024 * 1024;
const MAX_SPRITE_INDEX = 4095;

/** Decodes one Revision 274 Pix32 indexed sprite from already acquired archive members. */
export function decodeSpriteMask(data: Uint8Array, index: Uint8Array, sprite: number): SpriteMask {
  if (
    !(data instanceof Uint8Array) ||
    !(index instanceof Uint8Array) ||
    data.length > MAX_MEMBER_BYTES ||
    index.length > MAX_MEMBER_BYTES ||
    !Number.isInteger(sprite) ||
    sprite < 0 ||
    sprite > MAX_SPRITE_INDEX
  )
    throw new Error('INVALID_SPRITE_REQUEST');
  let dataOffset = 0;
  let indexOffset = 0;
  const read = (bytes: Uint8Array, offset: number, length: number): number => {
    if (offset < 0 || offset + length > bytes.length) throw new Error('TRUNCATED_SPRITE');
    let value = 0;
    for (let i = 0; i < length; i++) value = value * 256 + (bytes[offset + i] ?? 0);
    return value;
  };
  const indexByte = (): number => read(index, indexOffset++, 1);
  const indexShort = (): number => {
    const value = read(index, indexOffset, 2);
    indexOffset += 2;
    return value;
  };
  indexOffset = read(data, dataOffset, 2);
  dataOffset += 2;
  const originalWidth = indexShort();
  const originalHeight = indexShort();
  const paletteCount = indexByte();
  if (
    originalWidth === 0 ||
    originalHeight === 0 ||
    originalWidth * originalHeight > MAX_PIXELS ||
    paletteCount === 0
  )
    throw new Error('INVALID_SPRITE_GEOMETRY');
  // Pix32 converts every nonzero palette entry, including RGB zero, to a nonzero pixel.
  for (let i = 1; i < paletteCount; i++) {
    read(index, indexOffset, 3);
    indexOffset += 3;
  }
  for (let frame = 0; frame <= sprite; frame++) {
    const offsetX = indexByte();
    const offsetY = indexByte();
    const width = indexShort();
    const height = indexShort();
    const encoding = indexByte();
    const size = width * height;
    if (
      width === 0 ||
      height === 0 ||
      size > MAX_PIXELS ||
      offsetX + width > originalWidth ||
      offsetY + height > originalHeight
    )
      throw new Error('INVALID_SPRITE_GEOMETRY');
    if (encoding !== 0 && encoding !== 1) throw new Error('UNSUPPORTED_SPRITE_ENCODING');
    if (dataOffset + size > data.length) throw new Error('TRUNCATED_SPRITE');
    const pixels = frame === sprite ? new Uint8Array(size) : null;
    for (let position = 0; position < size; position++) {
      const colour = data[dataOffset + position] ?? 0;
      if (colour >= paletteCount) throw new Error('INVALID_SPRITE_PALETTE_INDEX');
      if (pixels) {
        const target =
          encoding === 0 ? position : Math.floor(position / height) + (position % height) * width;
        pixels[target] = colour === 0 ? 0 : 1;
      }
    }
    dataOffset += size;
    if (pixels) return { originalWidth, originalHeight, offsetX, offsetY, width, height, pixels };
  }
  throw new Error('INVALID_SPRITE_REQUEST');
}
