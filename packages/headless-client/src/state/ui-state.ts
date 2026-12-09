import type { ServerPacket } from '../protocol/packet-stream.ts';
import type { Freshness } from './evidence.ts';

/** A server-reported overlay setting, not proof that a viewer rendered it. */
type OverlaySetting = Readonly<{ status: Freshness; enabled: boolean | null }>;
/** Session-local inputs not observable through the game packet stream. */
type LocalUiFreshness = 'unknown' | 'stale';

/** Retains only proven server UI settings while leaving unobserved viewer state unknown. */
export class UiState {
  private multiway: boolean | null = null;
  private rebootNotice: boolean | null = null;
  private multiwayInvalid = false;
  private rebootInvalid = false;
  private incomplete = false;
  private stale = false;

  /** Withholds packet-derived settings while a later server frame is incomplete. */
  setInputIncomplete(incomplete: boolean): void {
    if (!this.stale) this.incomplete = incomplete;
  }

  /** Permanently retires this session's UI evidence on disconnect or protocol failure. */
  invalidate(): void {
    this.stale = true;
  }

  /** Records supported server settings without inferring graphical input or rendering. */
  apply(packet: ServerPacket): void {
    if (this.stale) return;
    if (packet.name === 'SET_MULTIWAY') {
      if (packet.payload.length !== 1 || (packet.payload[0] !== 0 && packet.payload[0] !== 1))
        this.multiwayInvalid = true;
      else if (!this.multiwayInvalid) this.multiway = packet.payload[0] === 1;
    } else if (packet.name === 'UPDATE_REBOOT_TIMER') {
      if (packet.payload.length !== 2) this.rebootInvalid = true;
      else if (!this.rebootInvalid)
        this.rebootNotice = (((packet.payload[0] ?? 0) << 8) | (packet.payload[1] ?? 0)) !== 0;
    }
  }

  /** Returns server-reported multiway state; it does not prove a viewer drew the indicator. */
  multiwaySetting(): OverlaySetting {
    return this.setting(this.multiway, this.multiwayInvalid);
  }

  /** Returns whether the last server reboot timer enables the notice, not its remaining time. */
  rebootNoticeSetting(): OverlaySetting {
    return this.setting(this.rebootNotice, this.rebootInvalid);
  }

  /** Returns unknown for local viewer states not carried by the ordinary game protocol. */
  local(): Readonly<{
    contextMenu: LocalUiFreshness;
    drag: LocalUiFreshness;
    hover: LocalUiFreshness;
    feedback: LocalUiFreshness;
  }> {
    const status = this.stale ? 'stale' : 'unknown';
    return { contextMenu: status, drag: status, hover: status, feedback: status };
  }

  /** Copies one setting only while the packet stream is current and valid. */
  private setting(value: boolean | null, invalid: boolean): OverlaySetting {
    if (this.stale) return { status: 'stale', enabled: invalid ? null : value };
    if (this.incomplete || invalid || value === null) return { status: 'unknown', enabled: null };
    return { status: 'known', enabled: value };
  }
}
