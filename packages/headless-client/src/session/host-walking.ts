import type { MovementOutcome, MovementScene } from '../actions/movement-controller.ts';
import { loadStaticAssets } from '../navigation/client-assets.ts';
import type { ClientAssetSource, StaticAssets } from '../navigation/client-assets.ts';
import { localPerception } from '../navigation/local-perception.ts';
import { movementWindowOrigin } from '../navigation/movement-window.ts';
import { MovementSceneProvider } from '../navigation/movement-scene.ts';
import { hasObservedRefreshEvidence } from '../navigation/observed-refresh.ts';
import type { SceneFreshness } from '../navigation/scene-freshness.ts';
import type { SceneJournalSnapshot } from '../navigation/scene-journal.ts';
import type { PositionObservation } from '../state/position.ts';

/** Reasons that mean no walk packet was handed to the transport. */
const unsentReasons: ReadonlySet<string> = new Set([
  'walking-not-prepared',
  'cancelled-before-request',
  'scene-or-position-unavailable',
  'unsupported-level',
  'invalid-scene-origin',
  'unsupported-scene-or-destination',
  'no-route-in-scene',
  'already-observed-at-destination',
  'route-exceeds-packet-limit',
  'state-changed-before-request',
  'action-unresolved',
]);

/** A walk result that says whether a request may have reached the server. */
export type WalkOutcome = Readonly<{
  status: 'completed' | 'unknown';
  reason: string;
  requestSent: boolean;
}>;

/** Session observations the walking scene needs; no credentials or lifecycle authority. */
export type WalkingObservations = Readonly<{
  position(): PositionObservation;
  sceneJournal(): SceneJournalSnapshot;
}>;

/** Adds the sent/unsent distinction; any unrecognized reason is treated as possibly sent. */
export function describeWalk(outcome: MovementOutcome): WalkOutcome {
  return { ...outcome, requestSent: !unsentReasons.has(outcome.reason) };
}

/** Holds host-validated static assets and builds verified scenes for one session. */
export class HostWalking {
  private readonly source: ClientAssetSource;
  private readonly checksums: Uint8Array;
  private assets: StaticAssets | null = null;
  private regionKey: string | null = null;

  /** The host supplies asset transport and the same checksums used for login. */
  constructor(source: ClientAssetSource, checksums: Uint8Array) {
    this.source = source;
    this.checksums = checksums;
  }

  /** Loads the current region and its neighbours; static assets are not scene freshness. */
  async prepare(position: PositionObservation, signal: AbortSignal): Promise<boolean> {
    if (position.status !== 'known') return false;
    try {
      // A refresh that fails keeps the previous validated assets; they are replaced atomically.
      const loaded = await loadStaticAssets(
        this.source,
        this.checksums,
        Math.floor(position.tile.x / 64),
        Math.floor(position.tile.z / 64),
        signal,
      );
      this.assets = loaded;
      this.regionKey = `${Math.floor(position.tile.x / 64)},${Math.floor(position.tile.z / 64)}`;
      return true;
    } catch {
      return false;
    }
  }

  /** The validated static assets, if prepared. */
  get staticAssets(): StaticAssets | null {
    return this.assets;
  }

  /** The region the loaded assets were prepared around, or null before preparation. */
  get preparedRegion(): string | null {
    return this.regionKey;
  }

  /** Whether static assets are loaded for a walk. */
  get prepared(): boolean {
    return this.assets !== null;
  }

  /** Builds a scene only if refresh evidence, local perception and position all agree. */
  scene(freshness: SceneFreshness, observations: WalkingObservations): MovementScene | null {
    const assets = this.assets;
    if (!assets) return null;
    return new MovementSceneProvider(
      assets,
      freshness,
      () => observations.sceneJournal(),
      () => observations.position(),
      hasObservedRefreshEvidence,
      () => {
        const position = observations.position();
        const window =
          position.status === 'known' ? movementWindowOrigin(assets.origin, position.tile) : null;
        return window ? localPerception(freshness, window, position) : null;
      },
    ).capture();
  }
}
