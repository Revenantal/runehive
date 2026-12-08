/** One PixFont glyph's decoded geometry, row-major opacity and client-computed advance. */
export type FontGlyph = Readonly<{
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  advance: number;
  /** One byte per pixel: zero is transparent and one paints; this buffer is caller-owned. */
  pixels: Uint8Array;
}>;

/** Glyphs indexed by the client's 8-bit character codes and the baseline height it computes. */
export type FontMask = Readonly<{ height: number; glyphs: readonly FontGlyph[] }>;

const MAX_MEMBER_BYTES = 8 * 1024 * 1024;
const MAX_GLYPH_PIXELS = 1024 * 1024;
const MAX_TOTAL_PIXELS = 4 * 1024 * 1024;

/** Decodes Revision 274 PixFont members without fetching or rendering client assets. */
export function decodeFontMask(data: Uint8Array, index: Uint8Array, quill: boolean): FontMask {
  if (
    !(data instanceof Uint8Array) ||
    !(index instanceof Uint8Array) ||
    data.length > MAX_MEMBER_BYTES ||
    index.length > MAX_MEMBER_BYTES ||
    typeof quill !== 'boolean'
  )
    throw new Error('INVALID_FONT_REQUEST');
  let indexOffset = 0;
  let dataOffset = 0;
  const read = (bytes: Uint8Array, offset: number, length: number): number => {
    if (offset < 0 || offset + length > bytes.length) throw new Error('TRUNCATED_FONT');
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
  indexOffset = read(data, dataOffset, 2) + 4;
  dataOffset += 2;
  const paletteCount = indexByte();
  const paletteBytes = Math.max(0, paletteCount - 1) * 3;
  if (indexOffset + paletteBytes > index.length) throw new Error('TRUNCATED_FONT');
  indexOffset += paletteBytes;
  const glyphs: FontGlyph[] = [];
  let fontHeight = 0;
  let totalPixels = 0;
  for (let code = 0; code < 256; code++) {
    indexByte(); // The client replaces the encoded horizontal offset when computing spacing.
    const offsetY = indexByte();
    const width = indexShort();
    const height = indexShort();
    const order = indexByte();
    const size = width * height;
    totalPixels += size;
    if (size > MAX_GLYPH_PIXELS || totalPixels > MAX_TOTAL_PIXELS)
      throw new Error('FONT_TOO_LARGE');
    if (order !== 0 && order !== 1) throw new Error('UNSUPPORTED_FONT_ENCODING');
    if (dataOffset + size > data.length) throw new Error('TRUNCATED_FONT');
    const pixels = new Uint8Array(size);
    const signed = new Int8Array(size);
    for (let position = 0; position < size; position++) {
      const target =
        order === 0 ? position : Math.floor(position / height) + (position % height) * width;
      const value = data[dataOffset + position] ?? 0;
      signed[target] = value;
      pixels[target] = value === 0 ? 0 : 1;
    }
    dataOffset += size;
    if (code < 128) fontHeight = Math.max(fontHeight, height);
    let offsetX = 1;
    let advance = width + 2;
    const start = Math.floor(height / 7);
    let left = 0;
    let right = 0;
    for (let y = start; y < height; y++) {
      // Zero-width typed-array reads yield undefined and produce NaN in the client.
      left += signed[y * width] ?? Number.NaN;
      right += signed[width + y * width - 1] ?? Number.NaN;
    }
    if (left <= start) {
      advance--;
      offsetX = 0;
    }
    if (right <= start) advance--;
    glyphs.push({ width, height, offsetX, offsetY, advance, pixels });
  }
  const space = glyphs[32];
  const spaceSource = glyphs[quill ? 73 : 105];
  if (!space || !spaceSource) throw new Error('INVALID_FONT_DATA');
  glyphs[32] = { ...space, advance: spaceSource.advance };
  return { height: fontHeight, glyphs };
}
