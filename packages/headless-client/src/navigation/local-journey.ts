import { planObservedDoorRoute } from './observed-door-route.ts';
import type { StaticAssets } from './client-assets.ts';
import type { SceneJournalSnapshot } from './scene-journal.ts';
import type { JourneyActionOutcome, JourneyOperations, JourneyStep } from './journey-runner.ts';
import type { MovementScene } from '../actions/movement-controller.ts';
import type { PositionObservation, Tile } from '../state/position.ts';
import type {
  NearbyLocations,
  NearbyLocation,
  InteractionOutcome,
} from '../session/host-interaction.ts';
import type { WalkOutcome } from '../session/host-walking.ts';

/** Trusted, already-coordinated operations and session-scoped observations. */
export type LocalJourneyPorts = Readonly<{
  position(): PositionObservation;
  scene(): MovementScene | null;
  journal(): SceneJournalSnapshot;
  assets(): StaticAssets | null;
  nearbyLocations(): NearbyLocations;
  /** `handoffWithin` lets a leg that merely heads for a far destination end a little early. */
  walkTo(
    target: Tile & Readonly<{ handoffWithin?: number }>,
    signal: AbortSignal,
  ): Promise<WalkOutcome>;
  interact(
    target: NearbyLocation,
    option: number,
    signal: AbortSignal,
  ): Promise<InteractionOutcome>;
}>;

/** Compares complete world positions without treating an unknown observation as a match. */
function sameTile(a: Tile, b: Tile): boolean {
  return a.x === b.x && a.z === b.z && a.level === b.level;
}

/** Creates a narrow adapter; callers must provide actions with arbitration and durable evidence. */
export function createLocalJourneyOperations(ports: LocalJourneyPorts): JourneyOperations {
  /** Plans one action from a fresh observation; route absence is unknown, not proven blockage. */
  function plan(destination: Tile): JourneyStep {
    const position = ports.position();
    const assets = ports.assets();
    const scene = ports.scene();
    if (position.status !== 'known' || !assets || !scene)
      return { kind: 'unavailable', reason: 'scene-or-position-unavailable' };
    const result = planObservedDoorRoute(
      assets,
      ports.journal(),
      scene,
      position.tile,
      destination,
    );
    if (result.status === 'unknown') return { kind: 'unavailable', reason: result.reason };
    const latest = ports.position();
    if (
      !scene.ticket.isCurrent() ||
      latest.status !== 'known' ||
      !sameTile(latest.tile, position.tile)
    )
      return { kind: 'unavailable', reason: 'state-changed-during-planning' };
    if (result.route.status === 'none')
      return { kind: 'unavailable', reason: 'no-route-in-observed-scene' };
    if (sameTile(position.tile, destination)) return { kind: 'arrived', position: position.tile };
    const first = result.route.crossings[0];
    if (!first) {
      const end = result.route.path.at(-1);
      if (!end) return { kind: 'unavailable', reason: 'no-route-in-observed-scene' };
      return {
        kind: 'walk',
        position: position.tile,
        target: result.partial
          ? { x: scene.origin.x + end.x, z: scene.origin.z + end.z, level: scene.level }
          : destination,
        // Only a leg that merely heads for a far destination may hand over before arrival.
        ...(result.partial ? { handoffWithin: 3 } : {}),
      };
    }
    const crossingStart = {
      x: scene.origin.x + first.from.x,
      z: scene.origin.z + first.from.z,
      level: scene.level,
    };
    if (!sameTile(position.tile, crossingStart))
      return { kind: 'walk', position: position.tile, target: crossingStart };
    const option = result.options.get(first.door);
    if (option === undefined) return { kind: 'unavailable', reason: 'door-option-unavailable' };
    return {
      kind: 'transition',
      position: position.tile,
      target: {
        x: scene.origin.x + first.door.tile.x,
        z: scene.origin.z + first.door.tile.z,
        level: scene.level,
      },
      id: first.door.id,
      option,
    };
  }

  /** Revalidates the observed action target; downstream actions own all admission and evidence. */
  async function execute(
    step: Extract<JourneyStep, { kind: 'walk' | 'transition' }>,
    signal: AbortSignal,
  ): Promise<JourneyActionOutcome> {
    const current = ports.position();
    if (current.status !== 'known' || !sameTile(current.tile, step.position))
      return { status: 'unknown', reason: 'position-changed-before-action' };
    if (step.kind === 'walk') {
      const result = await ports.walkTo(
        step.handoffWithin ? { ...step.target, handoffWithin: step.handoffWithin } : step.target,
        signal,
      );
      // A scene change after a settled write loses this walk's evidence; the walk gate decides
      // whether a fresh walk may supersede it, so replanning cannot overlap an uncertain write.
      if (
        result.status === 'unknown' &&
        result.requestSent &&
        ['observation-invalidated', 'handed-off-near-destination'].includes(result.reason)
      )
        return { status: 'interrupted', reason: result.reason };
      return {
        status: result.status === 'completed' ? 'completed' : 'unknown',
        reason: result.reason,
      };
    }
    const nearby = ports.nearbyLocations();
    if (nearby.status !== 'known')
      return { status: 'unknown', reason: 'door-observation-unavailable' };
    const matches = nearby.locations.filter(
      (location) =>
        location.id === step.id &&
        sameTile(location.tile, step.target) &&
        location.options.some(
          (option) => option.number === step.option && option.label.trim().toLowerCase() === 'open',
        ),
    );
    if (matches.length !== 1) return { status: 'unknown', reason: 'door-or-option-changed' };
    const target = matches[0];
    if (!target) return { status: 'unknown', reason: 'door-or-option-changed' };
    const result = await ports.interact(target, step.option, signal);
    if (result.status === 'completed') return { status: 'completed', reason: result.reason };
    if (result.reason === 'cannot-reach-reported' || result.reason === 'server-refused')
      return { status: 'refused', reason: result.reason };
    return { status: 'unknown', reason: result.reason };
  }
  return { plan, execute };
}
