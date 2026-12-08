import { JourneyProgress } from './journey-progress.ts';
import type { JourneyResult, RouteDiagnostics } from './journey-progress.ts';
import type { Tile } from '../state/position.ts';

/** One freshly planned action; the host owns all target validation and action authority. */
export type JourneyStep =
  | Readonly<{ kind: 'arrived'; position: Tile }>
  | Readonly<{
      kind: 'unavailable';
      reason: string;
      evidence?: Readonly<{ position: Tile; diagnostics: RouteDiagnostics }>;
    }>
  | Readonly<{ kind: 'walk'; position: Tile; target: Tile; handoffWithin?: number }>
  | Readonly<{
      kind: 'transition';
      position: Tile;
      target: Tile;
      id: number;
      option: number;
      /** Set when the option climbs to another level instead of opening a door. */
      climb?: 'up' | 'down';
    }>;

/** The action adapter must only report completion or refusal on recognized evidence. */
export type JourneyActionOutcome = Readonly<{
  /**
   * `interrupted` means a sent walk lost its scene evidence mid-way; the journey may replan from the
   * next observation, which the walk gate still refuses unless superseding is safe.
   */
  status: 'completed' | 'refused' | 'unknown' | 'interrupted';
  reason: string;
  /** A later sent walk was observed to arrive, superseding earlier interrupted walks. */
  supersedesInterrupted?: boolean;
}>;

/** Trusted host operations; planning must use a current, observation-limited scene. */
export type JourneyOperations = Readonly<{
  plan(destination: Tile): JourneyStep;
  /** Waits for scene updates without sending gameplay actions. */
  waitForScene?(signal: AbortSignal): Promise<void>;
  execute(
    step: Extract<JourneyStep, { kind: 'walk' | 'transition' }>,
    signal: AbortSignal,
  ): Promise<JourneyActionOutcome>;
}>;

/** Extra tiles of slack when judging whether a new position could follow the last action. */
const CONTINUITY_SLACK = 2;

/**
 * Whether `next` could plausibly result from executing `previous` from its observed position.
 * A respawn, teleport or other external displacement fails this check and must end the journey.
 */
function isContinuous(previous: JourneyStep, next: Tile): boolean {
  if (previous.kind !== 'walk' && previous.kind !== 'transition') return true;
  const from = previous.position;
  const horizontal = (a: Tile, b: Tile): number =>
    Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
  if (previous.kind === 'transition') {
    const climbs = previous.climb !== undefined;
    if (!climbs && next.level !== from.level) return false;
    if (climbs && Math.abs(next.level - from.level) > 1) return false;
    return (
      horizontal(from, next) <= horizontal(from, previous.target) + CONTINUITY_SLACK ||
      horizontal(previous.target, next) <= CONTINUITY_SLACK + 1
    );
  }
  if (next.level !== from.level) return false;
  return horizontal(from, next) <= horizontal(from, previous.target) + CONTINUITY_SLACK;
}

/** A single-use journey coordinator; it does not itself grant access to game actions. */
export class JourneyRunner {
  readonly progress = new JourneyProgress();
  private started = false;

  /** Binds a trusted planner and action adapter to this journey. */
  constructor(privateOperations: JourneyOperations) {
    this.operations = privateOperations;
  }

  private readonly operations: JourneyOperations;

  /** Replans after each confirmed action and stops on unknown or refused outcomes. */
  async run(
    destination: Tile,
    signal: AbortSignal,
    maxActions: number = 32,
  ): Promise<JourneyResult> {
    if (this.started) throw new Error('JOURNEY_ALREADY_STARTED');
    if (!Number.isSafeInteger(maxActions) || maxActions < 1 || maxActions > 256)
      throw new Error('INVALID_JOURNEY_BUDGET');
    this.started = true;
    let actions = 0;
    let sceneWaits = 0;
    let began = false;
    let pendingTransition: Tile | null = null;
    let lastPosition: Tile | null = null;
    let lastStep: JourneyStep | null = null;
    let interruptedWalk = false;
    const attempts = new Map<string, number>();
    /** Stores a terminal result exactly once. */
    const finish = (status: JourneyResult['status'], reason: string): JourneyResult => {
      const safeReason =
        typeof reason === 'string' && reason.length > 0 && reason.length <= 128
          ? reason
          : 'invalid-outcome-reason';
      const result = { status, reason: safeReason };
      this.progress.finish(result);
      return result;
    };
    while (true) {
      if (signal.aborted)
        return interruptedWalk
          ? finish('unknown', 'interrupted-walk-unresolved')
          : finish('cancelled', 'cancelled-between-actions');
      let step: JourneyStep;
      try {
        step = this.operations.plan(destination);
      } catch {
        return finish('unknown', 'planning-failed');
      }
      if (step.kind === 'unavailable') {
        if (step.evidence) this.progress.append({ type: 'route-unavailable', ...step.evidence });
        const transient = [
          'scene-stale',
          'scene-unavailable',
          'scene-or-position-unavailable',
          'locations-unavailable',
          'state-changed-during-planning',
        ].includes(step.reason);
        if (actions > 0 && transient && this.operations.waitForScene && sceneWaits < 20) {
          sceneWaits++;
          if (lastPosition)
            this.progress.append({ type: 'waiting-for-scene', position: lastPosition });
          try {
            await this.operations.waitForScene(signal);
          } catch {
            return signal.aborted && !interruptedWalk
              ? finish('cancelled', 'cancelled-while-waiting')
              : finish(
                  'unknown',
                  interruptedWalk ? 'interrupted-walk-unresolved' : 'scene-wait-failed',
                );
          }
          continue;
        }
        return finish('unknown', step.reason);
      }
      sceneWaits = 0;
      if (lastStep && 'position' in step && !isContinuous(lastStep, step.position)) {
        this.progress.append({ type: 'position-observed', position: step.position });
        return finish('unknown', 'unexpected-position-discontinuity');
      }
      lastPosition = step.position;
      if (!began) {
        this.progress.append({ type: 'started', position: step.position, destination });
        began = true;
      } else {
        this.progress.append({ type: 'position-observed', position: step.position });
      }
      if (pendingTransition) {
        this.progress.append({
          type: 'transition-observed',
          position: step.position,
          transition: pendingTransition,
        });
        pendingTransition = null;
      }
      if (step.kind === 'arrived') return finish('completed', 'arrival-observed');
      if (actions >= maxActions) return finish('unknown', 'action-budget-exhausted');
      const key = `${step.kind}:${step.position.x},${step.position.z},${step.position.level}>${step.target.x},${step.target.z}`;
      const seen = (attempts.get(key) ?? 0) + 1;
      attempts.set(key, seen);
      // The same observed position and next step three times means replanning is not progressing.
      if (seen >= 3) return finish('unknown', 'no-progress-detected');
      if (signal.aborted)
        return interruptedWalk
          ? finish('unknown', 'interrupted-walk-unresolved')
          : finish('cancelled', 'cancelled-before-action');
      let outcome: JourneyActionOutcome;
      lastStep = step;
      try {
        outcome = await this.operations.execute(step, signal);
      } catch {
        return finish('unknown', 'action-outcome-unknown');
      }
      actions++;
      if (!outcome || !['completed', 'refused', 'unknown', 'interrupted'].includes(outcome.status))
        return finish('unknown', 'invalid-action-outcome');
      if (outcome.status === 'interrupted') {
        interruptedWalk = true;
        if (signal.aborted) return finish('unknown', 'interrupted-walk-unresolved');
        if (this.operations.waitForScene)
          this.progress.append({ type: 'waiting-for-scene', position: step.position });
        try {
          await this.operations.waitForScene?.(signal);
        } catch {
          return finish(
            'unknown',
            signal.aborted ? 'interrupted-walk-unresolved' : 'scene-wait-failed',
          );
        }
        continue;
      }
      if (outcome.status === 'unknown') return finish('unknown', outcome.reason);
      if (outcome.status === 'refused')
        return interruptedWalk
          ? finish('unknown', 'interrupted-walk-unresolved')
          : finish('blocked', outcome.reason);
      if (step.kind === 'walk' && outcome.supersedesInterrupted === true) interruptedWalk = false;
      if (signal.aborted)
        return interruptedWalk
          ? finish('unknown', 'interrupted-walk-unresolved')
          : finish('cancelled', 'cancelled-after-settled-action');
      // The next plan must capture a fresh observed position and scene, not assume the target.
      if (step.kind === 'transition') pendingTransition = { ...step.target };
    }
  }
}
