import { findRoute } from '../navigation/route.ts';
import type { CollisionGrid } from '../navigation/route.ts';
import type { SceneTicket } from '../navigation/scene-freshness.ts';
import { compressRoute } from '../protocol/walk.ts';
import type { PositionObservation, Tile } from '../state/position.ts';
import { MovementGate } from './movement-gate.ts';

/** A scene snapshot whose reconciliation is established by its internal provider. */
export type MovementScene = Readonly<{
  origin: Readonly<{ x: number; z: number }>;
  level: number;
  grid: CollisionGrid;
  /** Copied client-perception mask when supplied by the scene provider. */
  observed?: Uint8Array;
  ticket: SceneTicket;
}>;
/** Evidence-based movement outcome, without claiming a timed-out action stopped. */
export type MovementOutcome = Readonly<{ status: 'completed' | 'unknown'; reason: string }>;
/** Adapters supplied by the owning session; they must never be exposed to generated scripts. */
export type MovementAdapters = Readonly<{
  position(): PositionObservation;
  scene(): MovementScene | null;
  send(start: Tile, waypoints: readonly Tile[], signal: AbortSignal): Promise<void>;
}>;

/** Coordinates one movement with current scene evidence and observed arrival. */
export class MovementController {
  private readonly gate: MovementGate;
  private readonly adapters: MovementAdapters;
  private notify: (() => void) | null = null;
  private activeTicket: SceneTicket | null = null;
  private awaitingSend = false;
  private pendingPosition: PositionObservation | null = null;
  private invalidation = 'observation-invalidated';
  /** True only when evidence was lost after a settled write, not after a timeout or failed write. */
  private supersedable = false;
  private destination: Tile | null = null;
  private handoffWithin = 0;

  /** Uses one session's state and guarded packet writer. */
  constructor(adapters: MovementAdapters, gate: MovementGate = new MovementGate()) {
    this.adapters = adapters;
    this.gate = gate;
  }

  /** Admits and observes a bounded same-region walk, stopping on uncertainty. */
  async moveTo(
    destination: Tile,
    signal: AbortSignal,
    handoffWithin = 0,
  ): Promise<MovementOutcome> {
    const previous = this.gate.snapshot().status;
    if (
      previous === 'active' ||
      (previous === 'unknown' && (!this.supersedable || this.awaitingSend || this.notify))
    )
      return { status: 'unknown', reason: 'action-unresolved' };
    if (signal.aborted) return { status: 'unknown', reason: 'cancelled-before-request' };
    const observed = this.adapters.position();
    const scene = this.adapters.scene();
    if (observed.status !== 'known' || !scene || !scene.ticket.isCurrent())
      return { status: 'unknown', reason: 'scene-or-position-unavailable' };
    const start = observed.tile;
    if (start.level !== destination.level || scene.level !== start.level)
      return { status: 'unknown', reason: 'unsupported-level' };
    const origin = scene.origin;
    if (![origin.x, origin.z].every(Number.isSafeInteger))
      return { status: 'unknown', reason: 'invalid-scene-origin' };
    const localStart = { x: start.x - origin.x, z: start.z - origin.z };
    const localTarget = { x: destination.x - origin.x, z: destination.z - origin.z };
    let route;
    try {
      route = findRoute(scene.grid, localStart, localTarget);
    } catch {
      return { status: 'unknown', reason: 'unsupported-scene-or-destination' };
    }
    if (route === null) return { status: 'unknown', reason: 'no-route-in-scene' };
    if (route.length === 0)
      return { status: 'completed', reason: 'already-observed-at-destination' };
    const corners = compressRoute(localStart, route);
    if (corners.length > 24) return { status: 'unknown', reason: 'route-exceeds-packet-limit' };
    const latest = this.adapters.position();
    if (
      !scene.ticket.isCurrent() ||
      latest.status !== 'known' ||
      latest.tile.x !== start.x ||
      latest.tile.z !== start.z ||
      latest.tile.level !== start.level
    )
      return { status: 'unknown', reason: 'state-changed-before-request' };
    if (!this.gate.begin(destination, this.supersedable))
      return { status: 'unknown', reason: 'action-unresolved' };
    this.supersedable = false;
    this.invalidation = 'observation-invalidated';
    this.activeTicket = scene.ticket;
    this.destination = destination;
    // A caller that will immediately follow with another walk may hand over a little early, but
    // only when the destination is clearly farther than the hand-over distance.
    this.handoffWithin =
      Number.isSafeInteger(handoffWithin) &&
      handoffWithin > 0 &&
      handoffWithin <= 8 &&
      Math.max(Math.abs(start.x - destination.x), Math.abs(start.z - destination.z)) >
        handoffWithin * 2
        ? handoffWithin
        : 0;
    const waypoints = corners.map((corner) => ({
      x: corner.x + origin.x,
      z: corner.z + origin.z,
      level: start.level,
    }));
    this.awaitingSend = true;
    try {
      await this.adapters.send(start, waypoints, signal);
    } catch {
      this.awaitingSend = false;
      this.pendingPosition = null;
      this.supersedable = false;
      this.gate.invalidate();
      return { status: 'unknown', reason: 'request-outcome-unknown' };
    }
    this.awaitingSend = false;
    const pending = this.pendingPosition;
    this.pendingPosition = null;
    if (signal.aborted) {
      this.supersedable = false;
      this.gate.invalidate();
      return { status: 'unknown', reason: 'deadline-or-cancellation' };
    }
    if (pending) this.update(pending);
    if (this.gate.snapshot().status === 'completed')
      return { status: 'completed', reason: 'arrival-observed' };
    if (this.gate.snapshot().status === 'unknown')
      return { status: 'unknown', reason: this.invalidation };
    return new Promise((resolve) => {
      /** Resolves after the host reports arrival or an invalidation. */
      const wake = (): void => {
        const status = this.gate.snapshot().status;
        if (status === 'active') return;
        signal.removeEventListener('abort', abort);
        this.notify = null;
        resolve(
          status === 'completed'
            ? { status: 'completed', reason: 'arrival-observed' }
            : { status: 'unknown', reason: this.invalidation },
        );
      };
      /** Ends waiting without claiming that the game action was cancelled. */
      const abort = (): void => {
        this.supersedable = false;
        this.gate.invalidate();
        wake();
      };
      this.notify = wake;
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      else wake();
    });
  }

  /** Reports whether a previous movement is active or unresolved. */
  hasUnresolved(): boolean {
    const status = this.gate.snapshot().status;
    return status === 'active' || status === 'unknown';
  }

  /**
   * Reports whether movement state should stop a logout request. An in-flight walk, a pending
   * write, or an unknown outcome after a timeout or failed write still blocks it; a walk whose
   * evidence was lost after its write settled does not, since ending the session is not a walk.
   */
  blocksLogout(): boolean {
    const status = this.gate.snapshot().status;
    if (status === 'active' || this.awaitingSend || this.notify) return true;
    return status === 'unknown' && !this.supersedable;
  }

  /** Applies ordered scene/position changes to an active or unresolved movement. */
  update(position: PositionObservation): void {
    // Another session has no ticket for this controller's prior or active action.
    if (!this.activeTicket) return;
    if (this.activeTicket && !this.activeTicket.isCurrent()) {
      // A scene change after a settled write loses evidence but does not make a new walk unsafe.
      if (this.gate.snapshot().status === 'active') this.supersedable = true;
      this.gate.invalidate();
      this.notify?.();
      return;
    }
    if (this.awaitingSend && position.status === 'known') {
      this.pendingPosition = position;
      return;
    }
    if (
      position.status === 'known' &&
      this.handoffWithin > 0 &&
      this.destination &&
      !this.awaitingSend &&
      this.gate.snapshot().status === 'active' &&
      position.tile.level === this.destination.level &&
      (position.tile.x !== this.destination.x || position.tile.z !== this.destination.z) &&
      Math.max(
        Math.abs(position.tile.x - this.destination.x),
        Math.abs(position.tile.z - this.destination.z),
      ) <= this.handoffWithin
    ) {
      // The character is nearly there and the caller will send the next leg: end this one now,
      // unknown by design, and let a fresh walk supersede it while the character keeps moving.
      this.supersedable = true;
      this.invalidation = 'handed-off-near-destination';
      this.gate.invalidate();
      this.notify?.();
      return;
    }
    if (position.status === 'known') this.gate.observe(position.tile);
    else this.gate.invalidate();
    if (this.gate.snapshot().status === 'completed') this.activeTicket = null;
    this.notify?.();
  }

  /** Records loss of evidence without implying that the game action stopped. */
  invalidate(reason = 'observation-invalidated'): void {
    if (!this.activeTicket) return;
    if (this.gate.snapshot().status === 'active') {
      this.invalidation = reason;
      this.supersedable = reason === 'human-input-observed';
    }
    this.gate.invalidate();
    this.notify?.();
  }
}
