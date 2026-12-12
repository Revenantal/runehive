import { MovementController } from '../actions/movement-controller.ts';
import type { MovementGate } from '../actions/movement-gate.ts';
import type { MovementOutcome, MovementScene } from '../actions/movement-controller.ts';
import type { SceneFreshness } from '../navigation/scene-freshness.ts';
import type { SceneJournalSnapshot } from '../navigation/scene-journal.ts';
import type { Isaac } from '../protocol/isaac.ts';
import { encodeGroundItemOption, encodeLocationOption } from '../protocol/interaction.ts';
import type { GroundItemOption } from '../protocol/interaction.ts';
import type { LocationOption } from '../protocol/interaction.ts';
import { encodeHumanPacket } from '../protocol/human-input.ts';
import type { HumanInputPacket } from '../protocol/human-input.ts';
import type { OpcodeCipher } from '../protocol/packet-stream.ts';
import { encodeWalk } from '../protocol/walk.ts';
import type { InterfaceTracker } from '../state/interfaces.ts';
import type { GameEvidence } from '../state/evidence.ts';
import type { GroundItemsView } from '../state/ground-items.ts';
import type { NpcsView } from '../state/npcs.ts';
import { loginSession } from './login-session.ts';
import type { LoginResult, LoginTransport, SessionLoginInputs } from './login-session.ts';
import { packWord } from '../protocol/word-pack.ts';
import { SessionObservations } from './observations.ts';
import type { BankModeEvidence } from './bank-mode-evidence.ts';
import type {
  IdleView,
  LocalAnimationView,
  LocalHitmarksView,
  PublicChatView,
} from '../state/public-chat-log.ts';
import type { PositionObservation, Tile } from '../state/position.ts';

/** Host-owned transport that can hand off login bytes to ordered session observation. */
export type SessionTransport = LoginTransport & {
  startStreaming(receiver: (chunk: Uint8Array) => void): void;
  watchFailure(listener: (reason: string) => void): void;
};

/** A minimal ordinary-player session; this internal component is not yet a public API. */
export class ClientSession {
  private readonly transport: SessionTransport;
  private readonly observations: SessionObservations;
  private readonly outgoing: Isaac;
  private readonly movement: MovementController;
  private readonly sceneProvider: (freshness: SceneFreshness) => MovementScene | null;
  private closed = false;
  private writing = false;
  private loggingOut = false;
  private logoutObserver: ((reason: string) => void) | null = null;
  private humanInputListener: (() => void) | null = null;

  /** Attaches fresh session observations and invalidates them if transport fails. */
  constructor(
    transport: SessionTransport,
    accepted: Extract<LoginResult, { status: 'accepted' }>,
    sceneProvider: (freshness: SceneFreshness) => MovementScene | null = () => null,
    movementGate?: MovementGate,
    now?: () => number | null,
  ) {
    this.transport = transport;
    this.outgoing = accepted.outgoing;
    this.sceneProvider = sceneProvider;
    this.observations = new SessionObservations(
      accepted.incoming,
      () => {
        this.movement.update(this.observations.snapshot());
      },
      now,
    );
    this.movement = new MovementController(
      {
        position: () => this.position(),
        scene: () => sceneProvider(this.observations.scene),
        send: (start, waypoints, signal) => this.sendWalk(start, waypoints, signal),
      },
      movementGate,
    );
    transport.watchFailure((reason) => {
      this.closed = true;
      this.observations.disconnect();
      this.logoutObserver?.(reason);
    });
    transport.startStreaming((chunk) => {
      this.observations.receive(chunk);
      if (this.observations.error !== null) {
        this.closed = true;
        this.transport.close();
      }
    });
  }

  /** Returns an observed position, not a guessed initial coordinate. */
  position(): PositionObservation {
    return this.observations.snapshot();
  }

  /** The interface and dialogue tracker, for host-side wiring only. */
  get interfaceState(): InterfaceTracker {
    return this.observations.interfaceState;
  }

  /** Returns the internal count prompt observation. */
  countPrompt(): Readonly<{ sequence: number; open: boolean; fresh: boolean }> {
    return this.observations.countPrompt();
  }

  /** Returns internal bank-mode evidence without exposing selector actions to scripts. */
  get bankModeEvidence(): BankModeEvidence {
    return this.observations.bankMode;
  }

  /** Writes one validated intent packet without overlapping other cipher-dependent writes. */
  async sendIntent(
    build: (cipher: OpcodeCipher) => Uint8Array,
    signal: AbortSignal,
  ): Promise<void> {
    if (this.closed || this.loggingOut || signal.aborted) throw new Error('SESSION_CLOSED');
    if (this.writing) throw new Error('SESSION_WRITE_IN_PROGRESS');
    this.writing = true;
    try {
      await this.transport.write(build(this.outgoing), signal);
    } catch (error) {
      this.close();
      throw error;
    } finally {
      this.writing = false;
    }
  }

  /** Returns ground items in the zones the server keeps in sync, with freshness. */
  groundItems(): GroundItemsView {
    return this.observations.groundItems();
  }

  /** Returns the NPCs last reported in view, with freshness. */
  npcs(): NpcsView {
    return this.observations.npcs();
  }

  /** Returns internal scene evidence without granting movement authority. */
  sceneJournal(): SceneJournalSnapshot {
    return this.observations.journal.snapshot();
  }

  /** Captures a verified scene through the host-supplied provider, or null. */
  captureScene(): MovementScene | null {
    return this.sceneProvider(this.observations.scene);
  }

  /** Returns recent public chat the graphical client would show, with freshness. */
  publicChat(after: number): PublicChatView {
    return this.observations.publicChat.view(after);
  }

  /** Returns bounded local hitmark observations. */
  localHitmarks(after: number): LocalHitmarksView {
    return this.observations.publicChat.localHitmarks(after);
  }

  /** Reports activity only when the latest player update explicitly shows movement. */
  isIdle(): IdleView {
    return this.observations.publicChat.isIdle();
  }

  /** Returns the last received local animation instruction, not current idle status. */
  localAnimation(): LocalAnimationView {
    return this.observations.publicChat.animation();
  }

  /** Returns the ordered log of messages, experience and backpack changes. */
  get evidence(): GameEvidence {
    return this.observations.evidence;
  }

  /** Reports whether a previous walk is active or unresolved. */
  hasUnresolvedMovement(): boolean {
    return this.movement.hasUnresolved();
  }

  /**
   * Reports whether movement should stop a non-walk action: a walk in flight, a pending write, or
   * an unknown outcome after a timeout or failed write. A walk whose write settled but whose scene
   * evidence was later lost does not block, since a new action's own request supersedes it.
   */
  hasBlockingMovement(): boolean {
    return this.movement.blocksLogout();
  }

  /** Reports transport or protocol loss without exposing raw network details. */
  get error(): string | null {
    return this.observations.error;
  }

  /** Attempts a same-region move only when an internal scene provider establishes freshness. */
  async moveTo(
    destination: Tile,
    signal: AbortSignal,
    handoffWithin = 0,
  ): Promise<MovementOutcome> {
    return this.movement.moveTo(destination, signal, handoffWithin);
  }

  /** Writes a validated walk without overlapping other cipher-dependent writes. */
  private async sendWalk(
    start: Tile,
    waypoints: readonly Tile[],
    signal: AbortSignal,
  ): Promise<void> {
    if (this.closed || this.loggingOut || signal.aborted) throw new Error('SESSION_CLOSED');
    if (this.writing) throw new Error('SESSION_WRITE_IN_PROGRESS');
    this.writing = true;
    try {
      const packet = encodeWalk(this.outgoing, start, waypoints);
      await this.transport.write(packet, signal);
    } catch (error) {
      this.close();
      throw error;
    } finally {
      this.writing = false;
    }
  }

  /** Writes an optional operation-click walk followed by one location request as one unit. */
  async sendInteraction(
    start: Tile,
    waypoints: readonly Tile[],
    request: LocationOption,
    signal: AbortSignal,
  ): Promise<void> {
    if (this.closed || this.loggingOut || signal.aborted) throw new Error('SESSION_CLOSED');
    if (this.writing) throw new Error('SESSION_WRITE_IN_PROGRESS');
    this.writing = true;
    try {
      const packets = [
        ...(waypoints.length ? [encodeWalk(this.outgoing, start, waypoints, true)] : []),
        encodeLocationOption(this.outgoing, request),
      ];
      const bytes = new Uint8Array(packets.reduce((sum, packet) => sum + packet.length, 0));
      let at = 0;
      for (const packet of packets) {
        bytes.set(packet, at);
        at += packet.length;
      }
      await this.transport.write(bytes, signal);
    } catch (error) {
      this.close();
      throw error;
    } finally {
      this.writing = false;
    }
  }

  /** Writes an optional operation-click walk followed by one ground-item request as one unit. */
  async sendGroundItem(
    start: Tile,
    waypoints: readonly Tile[],
    request: GroundItemOption,
    signal: AbortSignal,
  ): Promise<void> {
    if (this.closed || this.loggingOut || signal.aborted) throw new Error('SESSION_CLOSED');
    if (this.writing) throw new Error('SESSION_WRITE_IN_PROGRESS');
    this.writing = true;
    try {
      const packets = [
        ...(waypoints.length ? [encodeWalk(this.outgoing, start, waypoints, true)] : []),
        encodeGroundItemOption(this.outgoing, request),
      ];
      const bytes = new Uint8Array(packets.reduce((sum, packet) => sum + packet.length, 0));
      let at = 0;
      for (const packet of packets) {
        bytes.set(packet, at);
        at += packet.length;
      }
      await this.transport.write(bytes, signal);
    } catch (error) {
      this.close();
      throw error;
    } finally {
      this.writing = false;
    }
  }

  /** Registers the host's reaction to a person acting through this session. */
  onHumanInput(listener: () => void): void {
    this.humanInputListener = listener;
  }

  /**
   * Forwards validated packets from a person's graphical client. Pending bot actions become
   * unknown first, so a human's effects can never confirm them. Packets are framed and written
   * in one synchronous step, so they cannot interleave with the bot's own cipher-ordered writes.
   */
  async sendHumanInput(packets: readonly HumanInputPacket[], signal: AbortSignal): Promise<void> {
    if (this.closed || this.loggingOut || signal.aborted || packets.length === 0)
      throw new Error('SESSION_CLOSED');
    this.movement.invalidate('human-input-observed');
    this.humanInputListener?.();
    try {
      const frames = packets.map((packet) => encodeHumanPacket(this.outgoing, packet));
      const bytes = new Uint8Array(frames.reduce((sum, frame) => sum + frame.length, 0));
      let at = 0;
      for (const frame of frames) {
        bytes.set(frame, at);
        at += frame.length;
      }
      await this.transport.write(bytes, signal);
    } catch (error) {
      this.close();
      throw error;
    }
  }

  /** Sends one keepalive; the host supplies a scheduler and a deadline. */
  async keepAlive(signal: AbortSignal): Promise<void> {
    if (this.closed || this.loggingOut) throw new Error('SESSION_CLOSED');
    if (this.writing) throw new Error('SESSION_WRITE_IN_PROGRESS');
    if (signal.aborted) throw new Error('SESSION_WRITE_ABORTED');
    this.writing = true;
    try {
      await this.transport.write(Uint8Array.of((120 + this.outgoing.nextInt) & 255), signal);
    } catch (error) {
      this.close();
      throw error;
    } finally {
      this.writing = false;
    }
  }

  /**
   * Sends one public chat message as the ordinary client does (colour 0, effect 0). A completed
   * write is not proof anyone saw it, so the result only says whether the bytes were written.
   */
  async sayPublic(text: string, signal: AbortSignal): Promise<'sent' | 'unknown'> {
    const packed = packWord(text);
    if (this.closed || this.loggingOut || signal.aborted) throw new Error('SESSION_CLOSED');
    if (this.writing) throw new Error('SESSION_WRITE_IN_PROGRESS');
    this.writing = true;
    try {
      const frame = new Uint8Array(4 + packed.length);
      frame[0] = (253 + this.outgoing.nextInt) & 255;
      frame[1] = 2 + packed.length;
      frame.set(packed, 4);
      await this.transport.write(frame, signal);
      return 'sent';
    } catch {
      this.close();
      return 'unknown';
    } finally {
      this.writing = false;
    }
  }

  /** Requests logout and reports whether transport closure was subsequently observed. */
  async requestLogout(signal: AbortSignal): Promise<Readonly<{ status: 'closed' | 'unknown' }>> {
    if (this.closed || this.loggingOut || signal.aborted || this.movement.blocksLogout())
      return { status: 'unknown' };
    if (this.writing) throw new Error('SESSION_WRITE_IN_PROGRESS');
    this.writing = true;
    this.loggingOut = true;
    let finish: (reason: string) => void = () => {};
    const closed = new Promise<string>((resolve) => {
      finish = resolve;
    });
    this.logoutObserver = finish;
    const abort = (): void => finish('ABORTED');
    signal.addEventListener('abort', abort, { once: true });
    try {
      if (signal.aborted) return { status: 'unknown' };
      const opcode = (9 + this.outgoing.nextInt) & 255;
      await this.transport.write(Uint8Array.of(opcode, 9, 154), signal);
      const reason = await closed;
      return { status: reason === 'TRANSPORT_CLOSED' ? 'closed' : 'unknown' };
    } catch {
      return { status: 'unknown' };
    } finally {
      signal.removeEventListener('abort', abort);
      this.logoutObserver = null;
      this.writing = false;
      if (!this.closed) this.close();
    }
  }

  /** Closes the transport; this is not a confirmed in-game logout. */
  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.observations.disconnect();
      this.transport.close();
    }
  }
}

/** Attempts an ordinary-player login, handing successful sessions to the observer. */
export async function openSession(
  transport: SessionTransport,
  inputs: SessionLoginInputs,
  signal: AbortSignal,
  sceneProvider?: (freshness: SceneFreshness) => MovementScene | null,
  movementGate?: MovementGate,
  now?: () => number | null,
): Promise<
  | Readonly<{ status: 'accepted'; session: ClientSession }>
  | Exclude<LoginResult, { status: 'accepted' }>
> {
  const result = await loginSession(transport, inputs, signal);
  if (result.status !== 'accepted') return result;
  try {
    return {
      status: 'accepted',
      session: new ClientSession(transport, result, sceneProvider, movementGate, now),
    };
  } catch (error) {
    transport.close();
    throw error;
  }
}
