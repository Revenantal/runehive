import { crc32 } from 'node:zlib';

const maxArchive = 8 * 1024 * 1024;
/** Host-supplied bzip2 decoder; it must enforce the requested output limit. */
export type BzipDecoder = (data: Uint8Array, maxOutputBytes: number) => Uint8Array;

/** Reads an unsigned big-endian value from a validated archive range. */
function number(data: Uint8Array, offset: number, length: number): number {
  if (offset < 0 || offset + length > data.length) throw new Error('TRUNCATED_CLIENT_ARCHIVE');
  let value = 0;
  for (let i = 0; i < length; i++) value = value * 256 + (data[offset + i] ?? 0);
  return value;
}

/** Computes the client archive's case-insensitive member hash. */
function memberHash(name: string): number {
  let hash = 0;
  for (const char of name.toUpperCase())
    hash = (Math.imul(hash, 61) + char.charCodeAt(0) - 32) >>> 0;
  return hash;
}

/** Decompresses the client's headerless bzip stream and checks its exact advertised size. */
function decompress(data: Uint8Array, size: number, bzip: BzipDecoder): Uint8Array {
  if (size > maxArchive) throw new Error('CLIENT_ARCHIVE_TOO_LARGE');
  const framed = new Uint8Array(data.length + 4);
  framed.set([66, 90, 104, 49]);
  framed.set(data, 4);
  const output = bzip(framed, size);
  if (!(output instanceof Uint8Array) || output.length !== size)
    throw new Error('CLIENT_ARCHIVE_SIZE_MISMATCH');
  return Uint8Array.from(output);
}

/** A checksum-verified archive with strict member bounds and no retained mutable input. */
export class ClientArchive {
  private readonly body: Uint8Array;
  private readonly compressedMembers: boolean;
  private readonly entries = new Map<
    number,
    Readonly<{ offset: number; size: number; stored: number }>
  >();
  private readonly bzip: BzipDecoder;

  /** Verifies the advertised CRC before decoding and indexing the archive. */
  constructor(raw: Uint8Array, expectedCrc: number, bzip: BzipDecoder) {
    if (
      !(raw instanceof Uint8Array) ||
      raw.length < 8 ||
      raw.length > maxArchive ||
      !Number.isInteger(expectedCrc) ||
      expectedCrc < 0 ||
      expectedCrc > 0xffffffff
    )
      throw new Error('INVALID_CLIENT_ARCHIVE');
    if (crc32(raw) !== expectedCrc) throw new Error('CLIENT_ARCHIVE_CRC_MISMATCH');
    const size = number(raw, 0, 3);
    const stored = number(raw, 3, 3);
    if (stored !== raw.length - 6 || size > maxArchive)
      throw new Error('INVALID_CLIENT_ARCHIVE_SIZE');
    this.bzip = bzip;
    this.compressedMembers = size === stored;
    this.body = this.compressedMembers
      ? Uint8Array.from(raw.subarray(6))
      : decompress(raw.subarray(6), size, bzip);
    const count = number(this.body, 0, 2);
    let offset = 2 + count * 10;
    if (offset > this.body.length) throw new Error('TRUNCATED_CLIENT_ARCHIVE');
    for (let i = 0; i < count; i++) {
      const at = 2 + i * 10;
      const hash = number(this.body, at, 4);
      const entrySize = number(this.body, at + 4, 3);
      const entryStored = number(this.body, at + 7, 3);
      if (
        entrySize > maxArchive ||
        offset + entryStored > this.body.length ||
        this.entries.has(hash)
      )
        throw new Error('INVALID_CLIENT_ARCHIVE_ENTRY');
      if (!this.compressedMembers && entrySize !== entryStored)
        throw new Error('INVALID_CLIENT_ARCHIVE_ENTRY');
      this.entries.set(hash, { offset, size: entrySize, stored: entryStored });
      offset += entryStored;
    }
    if (offset !== this.body.length) throw new Error('TRAILING_CLIENT_ARCHIVE');
  }

  /** Returns one named member, rejecting missing or incorrectly sized content. */
  get(name: string): Uint8Array {
    const entry = this.entries.get(memberHash(name));
    if (!entry) throw new Error('CLIENT_ARCHIVE_MEMBER_MISSING');
    const data = this.body.subarray(entry.offset, entry.offset + entry.stored);
    return this.compressedMembers ? decompress(data, entry.size, this.bzip) : Uint8Array.from(data);
  }
}
