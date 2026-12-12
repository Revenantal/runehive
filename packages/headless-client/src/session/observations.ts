import { SceneFreshness } from '../navigation/scene-freshness.ts';
import { SceneJournal } from '../navigation/scene-journal.ts';
import { PacketStream } from '../protocol/packet-stream.ts';
import type { OpcodeCipher } from '../protocol/packet-stream.ts';
import { SERVER_PACKETS } from '../protocol/server-packets.ts';
import { GameEvidence } from '../state/evidence.ts';
import { GroundItemTracker } from '../state/ground-items.ts';
import type { GroundItemsView } from '../state/ground-items.ts';
import { InterfaceTracker } from '../state/interfaces.ts';
import { NpcTracker } from '../state/npcs.ts';
import type { NpcsView } from '../state/npcs.ts';
import { PublicChatLog } from '../state/public-chat-log.ts';
import { PositionTracker } from '../state/position.ts';
import { ServerVarpEvidence } from '../state/server-varp-evidence.ts';
import { UiState } from '../state/ui-state.ts';
import type { PositionObservation } from '../state/position.ts';
import { BankModeEvidence } from './bank-mode-evidence.ts';

/** Tracks a session's player position from supported framed server packets. */
export class SessionObservations {
  private readonly frames: PacketStream;
  private readonly position = new PositionTracker();
  readonly scene = new SceneFreshness();
  readonly journal = new SceneJournal();
  readonly evidence = new GameEvidence();
  readonly serverVarps = new ServerVarpEvidence();
  readonly uiState = new UiState();
  readonly publicChat: PublicChatLog;
  private readonly npcTracker = new NpcTracker();
  private readonly groundTracker = new GroundItemTracker();
  readonly interfaceState = new InterfaceTracker();
  readonly bankMode = new BankModeEvidence(this.interfaceState, this.serverVarps);
  private countPromptSequence = 0;
  private countPromptOpen = false;
  private inputPending = false;
  private failure: string | null = null;
  private receiving = false;
  private readonly queuedChunks: Uint8Array[] = [];
  private queuedBytes = 0;
  private queuedCount = 0;
  private queueFailed = false;
  private readonly onUpdate: () => void;

  /** Creates a session-specific decoder with a fresh incoming cipher. */
  constructor(
    cipher: OpcodeCipher,
    onUpdate: () => void = () => {},
    now: () => number | null = () => null,
  ) {
    this.frames = new PacketStream(cipher, SERVER_PACKETS, 65535);
    this.onUpdate = onUpdate;
    this.publicChat = new PublicChatLog(now);
  }

  /** Applies received data in arrival order, including reentrant callback input. */
  receive(chunk: Uint8Array): void {
    if (this.failure !== null) return;
    this.bankMode.noteInput();
    if (this.receiving) {
      this.setInputPending(true);
      if (this.queuedCount >= 1024 || chunk.length > 1024 * 1024 - this.queuedBytes) {
        this.queueFailed = true;
        this.fail('REENTRANT_INPUT_LIMIT');
        return;
      }
      this.queuedCount++;
      this.queuedBytes += chunk.length;
      this.queuedChunks.push(Uint8Array.from(chunk));
      return;
    }
    this.receiving = true;
    try {
      this.receiveChunk(chunk);
      while (this.failure === null && this.queuedChunks.length > 0) {
        const next = this.queuedChunks.shift();
        if (next) this.receiveChunk(next, true);
      }
      if (this.queueFailed) this.onUpdate();
    } finally {
      this.queuedChunks.length = 0;
      this.queuedBytes = 0;
      this.queuedCount = 0;
      this.queueFailed = false;
      this.receiving = false;
    }
  }

  /** Processes one chunk while later callback input remains queued. */
  private receiveChunk(chunk: Uint8Array, queued = false): void {
    try {
      const packets = this.frames.push(chunk);
      const streamPending =
        this.frames.incomplete || this.frames.error !== null || this.queuedChunks.length > 0;
      this.setInputPending(
        streamPending || packets.length > 1,
        streamPending || (queued && packets.length > 1),
      );
      if (this.frames.incomplete) this.onUpdate();
      let rebuildPending = false;
      for (const [index, packet] of packets.entries()) {
        if (this.failure !== null) break;
        const streamPending =
          this.frames.incomplete || this.frames.error !== null || this.queuedChunks.length > 0;
        this.setInputPending(
          streamPending || index < packets.length - 1,
          streamPending || (queued && index < packets.length - 1),
        );
        // A rebuild retires the scene only after the player update that follows it, so an arrival
        // reported by that same update can still be recognised.
        if (packet.name === 'REBUILD_NORMAL') rebuildPending = true;
        else this.scene.onPacket(packet.name);
        if (packet.name === 'P_COUNTDIALOG') {
          this.countPromptSequence++;
          this.countPromptOpen = true;
        } else if (
          ['IF_OPENMAIN_SIDE', 'IF_CLOSE', 'IF_OPENMAIN', 'IF_OPENSIDE'].includes(packet.name)
        ) {
          this.countPromptOpen = false;
        }
        this.evidence.apply(packet);
        this.serverVarps.apply(packet);
        this.uiState.apply(packet);
        this.interfaceState.apply(packet);
        this.bankMode.notePacket(packet);
        let zoneShift = false;
        if (packet.name === 'REBUILD_NORMAL') this.position.rebuild(packet.payload);
        else if (packet.name === 'PLAYER_INFO') {
          const previous = this.position.snapshot();
          this.position.update(packet.payload);
          const current = this.position.snapshot();
          zoneShift =
            previous.status === 'known' &&
            current.status === 'known' &&
            (previous.tile.level !== current.tile.level ||
              Math.floor(previous.tile.x / 8) !== Math.floor(current.tile.x / 8) ||
              Math.floor(previous.tile.z / 8) !== Math.floor(current.tile.z / 8));
          this.publicChat.apply(packet.payload);
        } else if (packet.name === 'NPC_INFO') {
          const own = this.position.snapshot();
          this.npcTracker.apply(packet.payload, own.status === 'known' ? own.tile : null);
        }
        this.groundTracker.apply(packet, this.position.snapshot());
        const changesBefore = this.journal.changeCount;
        this.journal.accept(packet, this.position.snapshot());
        if (this.journal.changeCount !== changesBefore) this.scene.invalidate();
        if (
          (zoneShift && !this.journal.isInvalid) ||
          (rebuildPending && packet.name === 'PLAYER_INFO')
        ) {
          // Let an already-dispatched walk observe its exact destination before retiring the old
          // ticket. A non-arrival or an unsettled write remains unresolved after invalidation.
          this.onUpdate();
          if (this.failure !== null) break;
          this.scene.invalidate();
          if (packet.name === 'PLAYER_INFO') rebuildPending = false;
        }
        if (this.journal.isInvalid) this.scene.invalidate();
        this.onUpdate();
      }
      if (rebuildPending) this.scene.invalidate();
      if (this.frames.error !== null && this.failure === null) {
        this.fail(this.frames.error);
        this.onUpdate();
      }
    } catch {
      if (this.failure === null) {
        this.fail('INVALID_STATE_PACKET');
        this.onUpdate();
      }
    }
  }

  /** Withholds shared-stream freshness until all known pending input is applied. */
  private setInputPending(pending: boolean, scenePending: boolean = pending): void {
    this.inputPending = pending;
    if (pending) this.bankMode.notePending();
    this.scene.setInputIncomplete(scenePending);
    this.uiState.setInputIncomplete(pending);
    this.serverVarps.setInputIncomplete(pending);
    this.interfaceState.setInputIncomplete(pending);
  }

  /** Retires all state without recursively notifying a callback that supplied bad input. */
  private fail(reason: string): void {
    this.failure ??= reason;
    this.position.invalidate();
    this.evidence.invalidate();
    this.serverVarps.invalidate();
    this.uiState.invalidate();
    this.publicChat.invalidate();
    this.npcTracker.invalidate();
    this.groundTracker.invalidate();
    this.interfaceState.invalidate();
    this.scene.disconnect();
    this.journal.disconnect();
  }

  /** Reports prompt state only after all received packet input is settled. */
  countPrompt(): Readonly<{ sequence: number; open: boolean; fresh: boolean }> {
    return {
      sequence: this.countPromptSequence,
      open: this.countPromptOpen,
      fresh: !this.inputPending && this.failure === null,
    };
  }

  /** Returns ground items in the zones the server keeps in sync, with freshness. */
  groundItems(): GroundItemsView {
    return this.groundTracker.snapshot(this.position.snapshot());
  }

  /** Returns the NPCs last reported in view, with freshness. */
  npcs(): NpcsView {
    return this.npcTracker.snapshot();
  }

  /** Invalidates the session on transport closure without claiming movement stopped. */
  disconnect(): void {
    this.failure ??= 'DISCONNECTED';
    this.position.invalidate();
    this.evidence.invalidate();
    this.serverVarps.invalidate();
    this.uiState.invalidate();
    this.publicChat.invalidate();
    this.npcTracker.invalidate();
    this.groundTracker.invalidate();
    this.interfaceState.invalidate();
    this.scene.disconnect();
    this.journal.disconnect();
    this.onUpdate();
  }

  /** Returns the observed position and freshness for this session. */
  snapshot(): PositionObservation {
    return this.position.snapshot();
  }

  /** Returns the stable protocol or transport failure, if any. */
  get error(): string | null {
    return this.failure;
  }
}
