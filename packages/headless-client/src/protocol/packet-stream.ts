import { Buffer } from 'node:buffer';

/** Packet length: fixed bytes, one-byte prefix, or two-byte prefix. */
export type PacketDefinition = Readonly<{ name: string; length: number }>;
/** A complete, framed server packet. */
export type ServerPacket = Readonly<{ opcode: number; name: string; payload: Uint8Array }>;
/** An opcode mask stream advances exactly once for each packet. */
export type OpcodeCipher = { readonly nextInt: number };

/** Frames supported server packets and permanently stops on unsupported or oversized input. */
export class PacketStream {
  private buffer: Buffer = Buffer.alloc(0);
  private opcode: number | null = null;
  private length: number | null = null;
  private failure: string | null = null;
  private readonly cipher: OpcodeCipher;
  private readonly definitions: ReadonlyMap<number, PacketDefinition>;
  private readonly maximumPacketBytes: number;

  /** Creates a stream with explicit protocol definitions and a bounded packet size. */
  constructor(
    cipher: OpcodeCipher,
    definitions: ReadonlyMap<number, PacketDefinition>,
    maximumPacketBytes: number,
  ) {
    if (
      !Number.isSafeInteger(maximumPacketBytes) ||
      maximumPacketBytes < 0 ||
      maximumPacketBytes > 65535
    )
      throw new RangeError('INVALID_PACKET_LIMIT');
    this.cipher = cipher;
    this.definitions = new Map(
      [...definitions].map(([opcode, definition]) => [opcode, { ...definition }]),
    );
    this.maximumPacketBytes = maximumPacketBytes;
  }

  /** Appends received bytes and returns only complete validated frames. */
  push(chunk: Uint8Array): readonly ServerPacket[] {
    if (this.failure !== null) return [];
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const packets: ServerPacket[] = [];
    while (this.failure === null) {
      if (this.opcode === null) {
        if (this.buffer.length < 1) break;
        this.opcode = ((this.buffer[0] ?? 0) - this.cipher.nextInt) & 255;
        this.buffer = this.buffer.subarray(1);
        this.length = null;
      }
      const definition = this.definitions.get(this.opcode);
      if (!definition || !Number.isInteger(definition.length) || definition.length < -2) {
        this.failure = 'UNKNOWN_PACKET';
        break;
      }
      if (this.length === null) {
        const prefix = definition.length === -1 ? 1 : definition.length === -2 ? 2 : 0;
        if (this.buffer.length < prefix) break;
        this.length =
          prefix === 0
            ? definition.length
            : prefix === 1
              ? (this.buffer[0] ?? 0)
              : this.buffer.readUInt16BE(0);
        this.buffer = this.buffer.subarray(prefix);
        if (this.length > this.maximumPacketBytes) {
          this.failure = 'PACKET_TOO_LARGE';
          break;
        }
      }
      if (this.buffer.length < this.length) break;
      packets.push({
        opcode: this.opcode,
        name: definition.name,
        payload: Uint8Array.from(this.buffer.subarray(0, this.length)),
      });
      this.buffer = this.buffer.subarray(this.length);
      this.opcode = null;
      this.length = null;
    }
    if (this.failure !== null) this.buffer = Buffer.alloc(0);
    return packets;
  }

  /** Reports whether an incoming frame has begun but is not complete. */
  get incomplete(): boolean {
    return this.opcode !== null || this.buffer.length > 0;
  }

  /** Reports a permanent framing failure without exposing packet contents. */
  get error(): string | null {
    return this.failure;
  }
}
