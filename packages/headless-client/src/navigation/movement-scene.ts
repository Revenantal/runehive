import { buildCandidateScene } from './candidate-scene.ts';
import { movementWindowOrigin } from './movement-window.ts';
import type { CandidateSceneResult } from './candidate-scene.ts';
import type { StaticAssets } from './client-assets.ts';
import type { SceneJournalSnapshot } from './scene-journal.ts';
import type { SceneFreshness, SceneTicket } from './scene-freshness.ts';
import type { MovementScene } from '../actions/movement-controller.ts';
import type { PositionObservation } from '../state/position.ts';

/** The candidate and its evidence must be independently approved before authorizing movement. */
export type SceneVerifier = (
  candidate: Extract<CandidateSceneResult, { status: 'candidate' }>,
  journal: Extract<SceneJournalSnapshot, { status: 'available' }>,
) => boolean;

/** Trusted evidence that collision-relevant geometry is observable for specific tiles. */
export type MovementPerceptionCoverage = Readonly<{
  origin: Readonly<{ x: number; z: number }>;
  level: number;
  observed: Uint8Array;
  ticket: SceneTicket;
}>;

/** Constructs tickets only after separate scene and perception evidence approve a candidate. */
export class MovementSceneProvider {
  private readonly assets: StaticAssets;
  private readonly freshness: SceneFreshness;
  private readonly journal: () => SceneJournalSnapshot;
  private readonly position: () => PositionObservation;
  private readonly verify: SceneVerifier;
  private readonly perception: () => MovementPerceptionCoverage | null;

  /** The default verifier refuses every candidate until live verification is established. */
  constructor(
    assets: StaticAssets,
    freshness: SceneFreshness,
    journal: () => SceneJournalSnapshot,
    position: () => PositionObservation,
    verify: SceneVerifier = () => false,
    perception: () => MovementPerceptionCoverage | null = () => null,
  ) {
    this.assets = assets;
    this.freshness = freshness;
    this.journal = journal;
    this.position = position;
    this.verify = verify;
    this.perception = perception;
  }

  /** Creates a ticket only while position, journal, collision and verifier remain valid. */
  capture(): MovementScene | null {
    const token = this.freshness.beginCapture();
    try {
      const position = this.position();
      const journal = this.journal();
      if (
        position.status !== 'known' ||
        journal.status !== 'available' ||
        position.tile.level !== journal.level ||
        Math.floor(position.tile.x / 8) * 8 !== journal.centerZone.x ||
        Math.floor(position.tile.z / 8) * 8 !== journal.centerZone.z
      )
        return null;
      const window = movementWindowOrigin(this.assets.origin, position.tile);
      if (!window) return null;
      const candidate = buildCandidateScene(
        this.assets,
        journal,
        this.assets.origin,
        position.tile.level,
        window,
      );
      if (candidate.status !== 'candidate' || !this.verify(candidate, journal)) return null;
      const perception = this.perception();
      if (
        !perception ||
        perception.origin.x !== window.x ||
        perception.origin.z !== window.z ||
        perception.level !== position.tile.level ||
        !(perception.observed instanceof Uint8Array) ||
        perception.observed.length !== 4096 ||
        !perception.ticket.isCurrent()
      )
        return null;
      const observed = Uint8Array.from(perception.observed);
      if (observed.some((value) => value !== 0 && value !== 1)) return null;
      const x = position.tile.x - window.x;
      const z = position.tile.z - window.z;
      if (x < 0 || x >= 64 || z < 0 || z >= 64 || observed[x * 64 + z] !== 1) return null;
      const blocked = Uint8Array.from(candidate.grid.blocked);
      for (let i = 0; i < blocked.length; i++) if (observed[i] !== 1) blocked[i] = 1;
      const after = this.position();
      if (
        after.status !== 'known' ||
        after.tile.x !== position.tile.x ||
        after.tile.z !== position.tile.z ||
        after.tile.level !== position.tile.level ||
        !perception.ticket.isCurrent()
      )
        return null;
      const ticket = this.freshness.commitCapture(token, true);
      return ticket
        ? {
            origin: window,
            level: position.tile.level,
            grid: { blocked, edges: Uint8Array.from(candidate.grid.edges) },
            observed,
            ticket: { isCurrent: () => ticket.isCurrent() && perception.ticket.isCurrent() },
          }
        : null;
    } catch {
      return null;
    }
  }
}
