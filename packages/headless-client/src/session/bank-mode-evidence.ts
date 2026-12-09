import type { ServerPacket } from '../protocol/packet-stream.ts';
import type { InterfaceTracker } from '../state/interfaces.ts';
import type { ServerVarpEvidence } from '../state/server-varp-evidence.ts';

declare const bankModeTokenBrand: unique symbol;
/** An internal observation token, not permission to interact with a selector. */
export type BankModeToken = Readonly<{
  mode: 'item' | 'note';
  sequence: number;
  [bankModeTokenBrand]: true;
}>;
type Binding = Readonly<{
  generation: number;
  revision: number;
  sequence: number;
  inputRevision: number;
  framingRevision: number;
}>;

/** Correlates recognized bank openings with fresh server varp reports for host use only. */
export class BankModeEvidence {
  private readonly interfaces: Pick<
    InterfaceTracker,
    'bankSelectorGeneration' | 'bankSelectorAppliedGeneration' | 'revision'
  >;
  private readonly varps: Pick<ServerVarpEvidence, 'view' | 'appliedView'>;
  private readonly tokens = new WeakMap<BankModeToken, Binding>();
  private report: Readonly<{ generation: number; sequence: number }> | null = null;
  private inputRevision = 0;
  private framingRevision = 0;
  private exhausted = false;

  /** Attaches the two ordered session trackers without exporting either to player scripts. */
  constructor(
    interfaces: Pick<
      InterfaceTracker,
      'bankSelectorGeneration' | 'bankSelectorAppliedGeneration' | 'revision'
    >,
    varps: Pick<ServerVarpEvidence, 'view' | 'appliedView'>,
  ) {
    this.interfaces = interfaces;
    this.varps = varps;
  }

  /** Retires exact-current tokens whenever the session receives another chunk. */
  noteInput(): void {
    if (this.inputRevision === Number.MAX_SAFE_INTEGER) this.exhausted = true;
    else this.inputRevision++;
  }

  /** Retires earlier comparisons when ordered input was incomplete or queued. */
  notePending(): void {
    if (this.framingRevision === Number.MAX_SAFE_INTEGER) this.exhausted = true;
    else this.framingRevision++;
  }

  /** Associates an applied varp 115 report with the currently recognized bank opening. */
  notePacket(packet: ServerPacket): void {
    if (packet.name !== 'VARP_SMALL' && packet.name !== 'VARP_LARGE') return;
    if (
      packet.payload.length < 2 ||
      (((packet.payload[0] ?? 0) << 8) | (packet.payload[1] ?? 0)) !== 115
    )
      return;
    const generation = this.interfaces.bankSelectorAppliedGeneration();
    const report = this.varps.appliedView(115);
    this.report =
      generation !== null && report.status === 'known' && report.sequence !== null
        ? { generation, sequence: report.sequence }
        : null;
  }

  /** Reads the last server report while the recognized bank is open; not proof of causation. */
  latestReport(): Readonly<{ mode: 'item' | 'note'; sequence: number; generation: number }> | null {
    const generation = this.interfaces.bankSelectorGeneration();
    const report = this.varps.view(115);
    if (
      this.exhausted ||
      generation === null ||
      report.status !== 'known' ||
      report.sequence === null ||
      (report.value !== 0 && report.value !== 1)
    )
      return null;
    return { mode: report.value === 0 ? 'item' : 'note', sequence: report.sequence, generation };
  }

  /** Captures only an explicitly reported 0/1 for this recognized opening. */
  capture(): BankModeToken | null {
    if (this.exhausted) return null;
    const generation = this.interfaces.bankSelectorGeneration();
    const report = this.varps.view(115);
    if (
      generation === null ||
      this.report?.generation !== generation ||
      report.status !== 'known' ||
      report.sequence === null ||
      report.sequence !== this.report.sequence ||
      (report.value !== 0 && report.value !== 1)
    )
      return null;
    const token = Object.freeze({
      mode: report.value === 0 ? 'item' : 'note',
      sequence: report.sequence,
    }) as BankModeToken;
    this.tokens.set(token, {
      generation,
      revision: this.interfaces.revision,
      sequence: report.sequence,
      inputRevision: this.inputRevision,
      framingRevision: this.framingRevision,
    });
    return token;
  }

  /** Revalidates an unmodified token against the exact current ordered observation. */
  isCurrent(token: BankModeToken): boolean {
    const binding = this.tokens.get(token);
    if (
      !binding ||
      this.exhausted ||
      binding.inputRevision !== this.inputRevision ||
      binding.framingRevision !== this.framingRevision
    )
      return false;
    const current = this.capture();
    return (
      current !== null &&
      this.interfaces.bankSelectorGeneration() === binding.generation &&
      this.interfaces.revision === binding.revision &&
      current.sequence === binding.sequence
    );
  }

  /** Finds a strictly later report in the same unchanged bank after a caller's baseline. */
  laterReport(token: BankModeToken): BankModeToken | null {
    const binding = this.tokens.get(token);
    if (!binding || this.exhausted || binding.framingRevision !== this.framingRevision) return null;
    const current = this.capture();
    if (
      !current ||
      this.interfaces.bankSelectorGeneration() !== binding.generation ||
      this.interfaces.revision !== binding.revision ||
      current.sequence <= binding.sequence
    )
      return null;
    return current;
  }
}
