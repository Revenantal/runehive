/** Reads a bounded number of high-order bits from a packet. */
export class Bits {
  private offset = 0;
  private readonly data: Uint8Array;
  private readonly truncated: string;
  /** Creates a reader over one bounded packet; `truncated` is the error code for a short packet. */
  constructor(data: Uint8Array, truncated = 'TRUNCATED_UPDATE') {
    this.data = data;
    this.truncated = truncated;
  }
  /** Number of bits not yet read. */
  get remaining(): number {
    return this.data.length * 8 - this.offset;
  }
  /** The byte offset after the last partly or fully read byte, where byte-aligned data resumes. */
  get alignedByteOffset(): number {
    return Math.ceil(this.offset / 8);
  }
  /** Consumes bits, rejecting a truncated packet. */
  read(count: number): number {
    if (this.offset + count > this.data.length * 8) throw new Error(this.truncated);
    let value = 0;
    for (let i = 0; i < count; i++) {
      const byte = this.data[Math.floor(this.offset / 8)] ?? 0;
      value = (value << 1) | ((byte >> (7 - (this.offset % 8))) & 1);
      this.offset++;
    }
    return value;
  }
}
