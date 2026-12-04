import type { Tile } from '../state/position.ts';

/** Bounded planning evidence; masked tiles must not be interpreted as confirmed obstacles. */
export type RouteDiagnostics = Readonly<{
  target:
    'outside-window' | 'outside-perception' | 'unrefreshed' | 'walkable' | 'not-walkable-or-masked';
  openableDoors: number;
  attributableDoors: number;
  interactionGoals: number | null;
  interactionSides: readonly ('north' | 'south' | 'east' | 'west')[] | null;
}>;

/** Navigation observations and decisions; an observed obstacle is not proof of a blocked journey. */
export type JourneyUpdate =
  | Readonly<{ type: 'started'; position: Tile; destination: Tile }>
  | Readonly<{ type: 'position-observed'; position: Tile }>
  | Readonly<{ type: 'obstacle-observed'; position: Tile; obstacle: Tile }>
  | Readonly<{ type: 'searching'; position: Tile }>
  | Readonly<{ type: 'route-found'; position: Tile }>
  | Readonly<{ type: 'backtracking'; position: Tile }>
  | Readonly<{ type: 'waiting-for-scene'; position: Tile }>
  | Readonly<{ type: 'route-unavailable'; position: Tile; diagnostics: RouteDiagnostics }>
  | Readonly<{ type: 'transition-observed'; position: Tile; transition: Tile }>;

/** A terminal result; unknown does not assert that a sent action was cancelled or failed. */
export type JourneyResult = Readonly<{
  status: 'completed' | 'blocked' | 'cancelled' | 'unknown';
  reason: string;
}>;

/** One ordered update, scoped to the lifetime of its owning journey. */
export type JourneyEvent = Readonly<{ seq: number; update: JourneyUpdate }>;
/** Recent updates after a cursor, plus the retained terminal result and loss indicator. */
export type JourneyProgressView = Readonly<{
  events: readonly JourneyEvent[];
  missed: boolean;
  result: JourneyResult | null;
}>;

/** Copies a world tile so a reader cannot mutate retained progress. */
function copyTile(tile: Tile): Tile {
  return { x: tile.x, z: tile.z, level: tile.level };
}

/** Copies every tile in a typed update at the producer and consumer boundaries. */
function copyUpdate(update: JourneyUpdate): JourneyUpdate {
  switch (update.type) {
    case 'started':
      return {
        type: update.type,
        position: copyTile(update.position),
        destination: copyTile(update.destination),
      };
    case 'obstacle-observed':
      return {
        type: update.type,
        position: copyTile(update.position),
        obstacle: copyTile(update.obstacle),
      };
    case 'route-unavailable':
      return {
        type: update.type,
        position: copyTile(update.position),
        diagnostics: {
          ...update.diagnostics,
          interactionSides: update.diagnostics.interactionSides
            ? [...update.diagnostics.interactionSides]
            : null,
        },
      };
    case 'transition-observed':
      return {
        type: update.type,
        position: copyTile(update.position),
        transition: copyTile(update.transition),
      };
    default:
      return { type: update.type, position: copyTile(update.position) };
  }
}

/** Retains bounded progress separately from the terminal result; reads never drive actions. */
export class JourneyProgress {
  private readonly events: JourneyEvent[] = [];
  private readonly capacity: number;
  private nextSequence = 1;
  private result: JourneyResult | null = null;

  /** Creates a per-journey buffer with a fixed maximum number of recent updates. */
  constructor(capacity: number = 64) {
    if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 1024)
      throw new Error('INVALID_JOURNEY_PROGRESS_CAPACITY');
    this.capacity = capacity;
  }

  /** Records an update unless the journey has finished; oldest updates are dropped on overflow. */
  append(update: JourneyUpdate): void {
    if (this.result !== null) throw new Error('JOURNEY_ALREADY_FINISHED');
    if (!Number.isSafeInteger(this.nextSequence)) throw new Error('JOURNEY_SEQUENCE_EXHAUSTED');
    this.events.push({ seq: this.nextSequence++, update: copyUpdate(update) });
    if (this.events.length > this.capacity) this.events.shift();
  }

  /** Retains the single final outcome independently of progress buffer overflow. */
  finish(result: JourneyResult): void {
    if (this.result !== null) throw new Error('JOURNEY_ALREADY_FINISHED');
    if (
      !['completed', 'blocked', 'cancelled', 'unknown'].includes(result.status) ||
      typeof result.reason !== 'string' ||
      result.reason.length < 1 ||
      result.reason.length > 128
    )
      throw new Error('INVALID_JOURNEY_RESULT');
    this.result = { status: result.status, reason: result.reason };
  }

  /** Returns a copy after a valid cursor; `missed` signals discarded earlier updates. */
  read(after: number = 0): JourneyProgressView {
    if (!Number.isSafeInteger(after) || after < 0 || after >= this.nextSequence)
      throw new Error('INVALID_JOURNEY_CURSOR');
    const first = this.events[0];
    return {
      events: this.events
        .filter((event) => event.seq > after)
        .map((event) => ({
          seq: event.seq,
          update: copyUpdate(event.update),
        })),
      missed: first !== undefined && first.seq > after + 1,
      result: this.result === null ? null : { ...this.result },
    };
  }
}
