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
  private failure: string | null = null;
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

  /** Applies received data, invalidating state on unsupported or malformed protocol input. */
  receive(chunk: Uint8Array): void {
    if (this.failure !== null) return;
    try {
      const packets = this.frames.push(chunk);
      this.scene.setInputIncomplete(this.frames.incomplete);
      this.uiState.setInputIncomplete(this.frames.incomplete || this.frames.error !== null);
      if (this.frames.incomplete) this.onUpdate();
      let rebuildPending = false;
      for (const packet of packets) {
        // A rebuild retires the scene only after the player update that follows it, so an arrival
        // reported by that same update can still be recognised.
        if (packet.name === 'REBUILD_NORMAL') rebuildPending = true;
        else this.scene.onPacket(packet.name);
        this.evidence.apply(packet);
        this.serverVarps.apply(packet);
        this.uiState.apply(packet);
        this.interfaceState.apply(packet);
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
          this.scene.invalidate();
          if (packet.name === 'PLAYER_INFO') rebuildPending = false;
        }
        if (this.journal.isInvalid) this.scene.invalidate();
        this.onUpdate();
      }
      if (rebuildPending) this.scene.invalidate();
      if (this.frames.error !== null) {
        this.failure = this.frames.error;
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
    } catch {
      this.failure = 'INVALID_STATE_PACKET';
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
