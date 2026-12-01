import type { Tile } from '../state/position.ts';

/** Evidence-backed status of a movement request. */
export type MovementStatus =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'active' | 'unknown'; destination: Tile }>
  | Readonly<{ status: 'completed'; destination: Tile; observed: Tile }>;

/** Serializes movement requests and preserves uncertainty after a timeout or disconnect. */
export class MovementGate {
  private current: MovementStatus = { status: 'idle' };

  /** Admits one destination, optionally superseding an unknown request. */
  begin(destination: Tile, supersedeUnknown = false): boolean {
    if (
      this.current.status === 'active' ||
      (this.current.status === 'unknown' && !supersedeUnknown)
    )
      return false;
    if (![destination.x, destination.z, destination.level].every(Number.isSafeInteger))
      throw new RangeError('INVALID_DESTINATION');
    this.current = { status: 'active', destination: { ...destination } };
    return true;
  }

  /** Recognizes arrival for an active request without clearing an uncertain action. */
  observe(tile: Tile): void {
    if (this.current.status !== 'active') return;
    const destination = this.current.destination;
    if (tile.x === destination.x && tile.z === destination.z && tile.level === destination.level)
      this.current = {
        status: 'completed',
        destination: { ...destination },
        observed: { ...tile },
      };
  }

  /** Marks an unresolved in-flight request unknown without implying physical cancellation. */
  invalidate(): void {
    if (this.current.status === 'active')
      this.current = { status: 'unknown', destination: { ...this.current.destination } };
  }

  /** Returns a detached status snapshot. */
  snapshot(): MovementStatus {
    if (this.current.status === 'idle') return { status: 'idle' };
    if (this.current.status === 'completed')
      return {
        status: 'completed',
        destination: { ...this.current.destination },
        observed: { ...this.current.observed },
      };
    return { status: this.current.status, destination: { ...this.current.destination } };
  }
}
