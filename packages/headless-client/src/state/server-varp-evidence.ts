import type { ServerPacket } from '../protocol/packet-stream.ts';
import type { Freshness } from './evidence.ts';

/** A server-reported value and its session-local update sequence, never a client prediction. */
type ServerVarpView = Readonly<{
  status: Freshness;
  value: number | null;
  sequence: number | null;
}>;

const MAX_VARPS = 1024;

/** Retains bounded server varp reports for host use without assuming unreported defaults. */
export class ServerVarpEvidence {
  private readonly values = new Map<number, Readonly<{ value: number; sequence: number }>>();
  private sequence = 0;
  private invalid = false;
  private incomplete = false;
  private stale = false;

  /** Withholds reports while a subsequent server frame is incomplete or invalid. */
  setInputIncomplete(incomplete: boolean): void {
    if (!this.stale) this.incomplete = incomplete;
  }

  /** Makes all reports stale permanently when the owning session ends. */
  invalidate(): void {
    this.stale = true;
  }

  /** Returns one report, withholding values after malformed input or capacity exhaustion. */
  view(id: number): ServerVarpView {
    const value = Number.isInteger(id) && id >= 0 && id <= 65535 ? this.values.get(id) : undefined;
    if (this.stale)
      return { status: 'stale', value: value?.value ?? null, sequence: value?.sequence ?? null };
    if (this.incomplete || this.invalid || !value)
      return { status: 'unknown', value: null, sequence: null };
    return { status: 'known', ...value };
  }

  /** Reads applied state while the session processes an ordered packet, not a public observation. */
  appliedView(id: number): ServerVarpView {
    const value = Number.isInteger(id) && id >= 0 && id <= 65535 ? this.values.get(id) : undefined;
    if (this.stale) return { status: 'stale', value: null, sequence: null };
    if (this.invalid || !value) return { status: 'unknown', value: null, sequence: null };
    return { status: 'known', ...value };
  }

  /** Records each valid server report, including repeated values, until invalidated. */
  apply(packet: ServerPacket): void {
    if (this.stale || this.invalid) return;
    const small = packet.name === 'VARP_SMALL';
    if (!small && packet.name !== 'VARP_LARGE') return;
    const payload = packet.payload;
    if (payload.length !== (small ? 3 : 6) || this.sequence === Number.MAX_SAFE_INTEGER) {
      this.fail();
      return;
    }
    const id = ((payload[0] ?? 0) << 8) | (payload[1] ?? 0);
    if (!this.values.has(id) && this.values.size >= MAX_VARPS) {
      this.fail();
      return;
    }
    const value = small
      ? ((payload[2] ?? 0) << 24) >> 24
      : ((payload[2] ?? 0) << 24) |
        ((payload[3] ?? 0) << 16) |
        ((payload[4] ?? 0) << 8) |
        (payload[5] ?? 0);
    this.values.set(id, { value, sequence: ++this.sequence });
  }

  /** Discards all retained values when completeness can no longer be trusted. */
  private fail(): void {
    this.invalid = true;
    this.values.clear();
  }
}
