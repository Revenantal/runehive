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
  private readonly gate = new MovementGate();
  private readonly adapters: MovementAdapters;
  private notify: (() => void) | null = null;
  private activeTicket: SceneTicket | null = null;

  /** Uses one session's state and guarded packet writer. */
  constructor(adapters: MovementAdapters) {
    this.adapters = adapters;
  }

  /** Admits and observes a bounded same-region walk, stopping on uncertainty. */
  async moveTo(destination: Tile, signal: AbortSignal): Promise<MovementOutcome> {
    if (this.gate.snapshot().status === 'active' || this.gate.snapshot().status === 'unknown')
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
    if (!this.gate.begin(destination)) return { status: 'unknown', reason: 'action-unresolved' };
    this.activeTicket = scene.ticket;
    const waypoints = corners.map((corner) => ({
      x: corner.x + origin.x,
      z: corner.z + origin.z,
      level: start.level,
    }));
    try {
      await this.adapters.send(start, waypoints, signal);
    } catch {
      this.gate.invalidate();
      return { status: 'unknown', reason: 'request-outcome-unknown' };
    }
    if (signal.aborted) {
      this.gate.invalidate();
      return { status: 'unknown', reason: 'deadline-or-cancellation' };
    }
    if (this.gate.snapshot().status === 'completed')
      return { status: 'completed', reason: 'arrival-observed' };
    if (this.gate.snapshot().status === 'unknown')
      return { status: 'unknown', reason: 'observation-invalidated' };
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
            : { status: 'unknown', reason: 'observation-invalidated' },
        );
      };
      /** Ends waiting without claiming that the game action was cancelled. */
      const abort = (): void => {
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

  /** Applies ordered scene/position changes to an active or unresolved movement. */
  update(position: PositionObservation): void {
    if (this.activeTicket && !this.activeTicket.isCurrent()) this.gate.invalidate();
    if (position.status === 'known') this.gate.observe(position.tile);
    else this.gate.invalidate();
    this.notify?.();
  }

  /** Records loss of evidence without implying that the game action stopped. */
  invalidate(): void {
    this.gate.invalidate();
    this.notify?.();
  }
}
