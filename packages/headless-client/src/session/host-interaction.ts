import type { MovementScene } from '../actions/movement-controller.ts';
import { buildCandidateScene } from '../navigation/candidate-scene.ts';
import { localPerceptionRadius } from '../navigation/local-perception.ts';
import { hasClearInteractionEdge } from '../navigation/interaction-reach.ts';
import { observeLocations } from '../navigation/observed-locations.ts';
import { hasObservedRefreshEvidence } from '../navigation/observed-refresh.ts';
import { findRoute } from '../navigation/route.ts';
import type { LocalTile } from '../navigation/route.ts';
import type { SceneJournalSnapshot } from '../navigation/scene-journal.ts';
import { compressRoute } from '../protocol/walk.ts';
import type { GroundItemOption } from '../protocol/interaction.ts';
import { BACKPACK_COMPONENT, WORN_COMPONENT } from '../state/evidence.ts';
import type { EvidenceEvent, GameEvidence } from '../state/evidence.ts';
import type { GroundItemsView } from '../state/ground-items.ts';
import type { MainInterfaceView } from '../state/interfaces.ts';
import type { PositionObservation, Tile } from '../state/position.ts';
import type { HostWalking } from './host-walking.ts';

/** A location the ordinary client could show nearby, with its client-visible numbered options. */
export type NearbyLocation = Readonly<{
  id: number;
  name: string;
  tile: Tile;
  distance: number;
  options: readonly Readonly<{ number: number; label: string }>[];
}>;
/** Observed nearby locations, or unknown when current scene evidence is unavailable. */
export type NearbyLocations =
  | Readonly<{ status: 'unknown' }>
  | Readonly<{ status: 'known'; locations: readonly NearbyLocation[] }>;
/** Evidence reported after an interaction request, uninterpreted apart from the target change. */
export type InteractionEvidence =
  | EvidenceEvent
  | Readonly<{ kind: 'location-changed'; tile: Tile; before: number; after: number | null }>
  | Readonly<{ kind: 'level-changed'; before: number; after: number }>
  | Readonly<{ kind: 'main-interface-changed'; before: number | null; after: number }>;
/** Optional fresh-evidence guard for one location request. */
export type InteractionPolicy = Readonly<{
  until: 'location-changed' | 'main-interface-changed';
  /** Opt in to a host-owned continuation of an observed woodcutting level-up page. */
  continueLevelUp?: 'woodcutting';
  guard?: Readonly<{
    messageAfter: number;
    item?: Readonly<{ component: number; slot: number; item: number }>;
  }>;
}>;
/** An interaction result that says whether a request may have reached the server. */
export type InteractionOutcome = Readonly<{
  status: 'completed' | 'unknown';
  reason: string;
  requestSent: boolean;
  evidence: readonly InteractionEvidence[];
}>;

/** Session pieces the interaction needs; none expose credentials or lifecycle control. */
export type InteractionSession = Readonly<{
  position(): PositionObservation;
  sceneJournal(): SceneJournalSnapshot;
  evidence: GameEvidence;
  scene(): MovementScene | null;
  hasUnresolvedMovement(): boolean;
  mainInterface?(): MainInterfaceView;
  /** Private host-only continuation while this exact interaction owns the action gate. */
  /** Whether a continued level-up page may still be followed by unlock pages. */
  levelUpChainOpen?(): boolean;
  /** Forgets any chain left open by an earlier interaction. */
  resetLevelUpChain?(): void;
  continueWoodcuttingLevelUp?(
    signal: AbortSignal,
    messageAfter: number,
  ): Promise<'none' | 'continued' | 'unknown'>;
  send(
    start: Tile,
    waypoints: readonly Tile[],
    request: Readonly<{ x: number; z: number; id: number; option: number }>,
    signal: AbortSignal,
  ): Promise<void>;
  /** Ground items the server keeps in sync; absent when ground interaction is not offered. */
  groundItems?(): GroundItemsView;
  /** Host-only client option numbers for an item lying on the ground; null if unavailable. */
  groundOptions?(item: number): readonly number[] | null;
  /** Writes a route then one ground-item request. */
  sendGroundItem?(
    start: Tile,
    waypoints: readonly Tile[],
    request: GroundItemOption,
    signal: AbortSignal,
  ): Promise<void>;
}>;
/** An item stack lying on a tile; `options` stay empty here and are labelled by the host layer. */
export type NearbyGroundItem = Readonly<{
  kind: 'ground-item';
  item: number;
  count: number;
  tile: Tile;
  distance: number;
  options: readonly Readonly<{ number: number; label: string }>[];
}>;
/** One observed thing the character could act on: a location or a ground item stack. */
export type NearbyObject = (NearbyLocation & Readonly<{ kind: 'location' }>) | NearbyGroundItem;
/**
 * Nearby locations and ground items together. `sources` says which were observed; an object kind
 * whose source is `false` is unknown, not absent.
 */
export type NearbyObjects =
  | Readonly<{ status: 'unknown' }>
  | Readonly<{
      status: 'known';
      objects: readonly NearbyObject[];
      sources: Readonly<{ locations: boolean; groundItems: boolean }>;
    }>;
/** Restricts `nearbyObjects` to static interactable locations or to dropped ground items. */
export type NearbyObjectsFilter = Readonly<{ kind?: 'location' | 'ground-item' }>;
/** What `interact` accepts: a location, or the ground item stack from `nearbyObjects`. */
export type InteractionTarget = NearbyLocation | NearbyGroundItem;

/** An outcome for a request refused before anything was sent. */
const unsent = (reason: string): InteractionOutcome => ({
  status: 'unknown',
  reason,
  requestSent: false,
  evidence: [],
});
const pollMs = 250;
/** Validates an optional declarative pre-send guard without trusting caller data. */
function validPolicy(policy: InteractionPolicy): boolean {
  if (
    !policy ||
    !['guard,until', 'until', 'continueLevelUp,guard,until'].includes(
      Object.keys(policy).sort().join(','),
    )
  )
    return false;
  if (!['location-changed', 'main-interface-changed'].includes(policy.until)) return false;
  if (
    policy.continueLevelUp !== undefined &&
    (policy.continueLevelUp !== 'woodcutting' ||
      policy.until !== 'location-changed' ||
      !policy.guard)
  )
    return false;
  const guard = policy.guard;
  if (guard === undefined) return true;
  if (
    !guard ||
    !['item,messageAfter', 'messageAfter'].includes(Object.keys(guard).sort().join(','))
  )
    return false;
  if (!Number.isSafeInteger(guard.messageAfter) || guard.messageAfter < 0) return false;
  const item = guard.item;
  return (
    item === undefined ||
    Boolean(
      item &&
      Object.keys(item).sort().join(',') === 'component,item,slot' &&
      [BACKPACK_COMPONENT, WORN_COMPONENT].includes(item.component) &&
      Number.isSafeInteger(item.slot) &&
      item.slot >= 0 &&
      Number.isSafeInteger(item.item) &&
      item.item >= 0,
    )
  );
}
/**
 * Wall-shaped locations such as doors and gates. The server counts one as reached from its own
 * tile, and only from certain neighbours depending on which edge it faces, so the safe approach
 * is to stand on its tile. A rectangle rule (any edge-adjacent tile) is wrong for them.
 */
const wallShapes = new Set([0, 1, 2, 3, 9]);
/** The server's refusal text for a target it will not walk to; it ends the interaction. */
const cannotReach = (evidence: readonly InteractionEvidence[]): string | null =>
  evidence.some((item) => item.kind === 'message' && /can't reach that/i.test(item.text))
    ? 'cannot-reach-reported'
    : null;

/** Lists nearby interactive locations and performs one bounded interaction at a time. */
export class HostInteraction {
  private readonly walking: HostWalking;
  private readonly session: InteractionSession;
  private state: 'idle' | 'active' | 'unknown' = 'idle';
  private humanInput = false;

  /** Binds interaction to one session and its host-validated assets. */
  constructor(walking: HostWalking, session: InteractionSession) {
    this.walking = walking;
    this.session = session;
  }

  /** Whether an interaction is active or unresolved. */
  get unresolved(): boolean {
    return this.state !== 'idle';
  }

  /** Records that a person acted through this session, so an active request cannot be confirmed. */
  noteHumanInput(): void {
    if (this.state === 'active') this.humanInput = true;
  }

  /** Lists interactive locations observed within the local perception square. */
  nearby(): NearbyLocations {
    const list = this.list();
    return list
      ? {
          status: 'known',
          locations: list.map((location) => ({
            id: location.id,
            name: location.name,
            tile: location.tile,
            distance: location.distance,
            options: location.options,
          })),
        }
      : { status: 'unknown' };
  }

  /** Lists observed interactive locations and ground item stacks within local perception. */
  nearbyObjects(filter?: NearbyObjectsFilter): NearbyObjects {
    const kind = filter?.kind;
    if (kind !== undefined && kind !== 'location' && kind !== 'ground-item')
      return { status: 'unknown' };
    const list = kind === 'ground-item' ? null : this.list();
    const position = this.session.position();
    const ground = kind === 'location' ? undefined : this.session.groundItems?.();
    const groundKnown = ground?.status === 'known' && position.status === 'known';
    if (!list && !groundKnown) return { status: 'unknown' };
    const objects: NearbyObject[] = (list ?? []).map((location) => ({
      kind: 'location' as const,
      id: location.id,
      name: location.name,
      tile: location.tile,
      distance: location.distance,
      options: location.options,
    }));
    if (groundKnown && position.status === 'known')
      for (const item of ground.items) {
        const distance = Math.max(
          Math.abs(item.tile.x - position.tile.x),
          Math.abs(item.tile.z - position.tile.z),
        );
        if (item.tile.level !== position.tile.level || distance > localPerceptionRadius) continue;
        objects.push({
          kind: 'ground-item',
          item: item.item,
          count: item.count,
          tile: item.tile,
          distance,
          options: [],
        });
      }
    objects.sort((a, b) => a.distance - b.distance || a.tile.x - b.tile.x || a.tile.z - b.tile.z);
    return {
      status: 'known',
      objects,
      sources: { locations: Boolean(list), groundItems: groundKnown },
    };
  }

  /** Observed interactive locations with the rotation needed to place their footprint. */
  private list():
    readonly (NearbyLocation & Readonly<{ rotation: number; shape: number }>)[] | null {
    const assets = this.walking.staticAssets;
    const position = this.session.position();
    const journal = this.session.sceneJournal();
    if (!assets || position.status !== 'known' || journal.status !== 'available') return null;
    const candidate = buildCandidateScene(assets, journal, assets.origin, position.tile.level);
    if (candidate.status !== 'candidate' || !hasObservedRefreshEvidence(candidate, journal))
      return null;
    const observed = observeLocations(assets, journal, assets.origin, position.tile.level);
    if (observed.status !== 'observed') return null;
    const locations: (NearbyLocation & Readonly<{ rotation: number; shape: number }>)[] = [];
    for (const location of observed.locations) {
      const label = assets.labels.get(location.id);
      const distance = Math.max(
        Math.abs(location.x - position.tile.x),
        Math.abs(location.z - position.tile.z),
      );
      if (!label || !label.name || distance > localPerceptionRadius) continue;
      const options = label.options.flatMap((text, index) =>
        text ? [{ number: index + 1, label: text }] : [],
      );
      if (!options.length) continue;
      locations.push({
        id: location.id,
        name: label.name,
        tile: { x: location.x, z: location.z, level: location.level },
        distance,
        options,
        rotation: location.rotation,
        shape: location.shape,
      });
    }
    locations.sort((a, b) => a.distance - b.distance || a.tile.x - b.tile.x || a.tile.z - b.tile.z);
    return locations;
  }

  /**
   * Walks to an observed location or ground item, requests one option and reports evidence. A
   * ground item completes only when it is seen entering the backpack.
   */
  async interact(
    target: InteractionTarget,
    option: number,
    signal: AbortSignal,
    policy?: InteractionPolicy,
  ): Promise<InteractionOutcome> {
    if (policy !== undefined && !validPolicy(policy)) return unsent('invalid-completion-policy');
    if ((target as { kind?: string } | null)?.kind === 'ground-item')
      return policy
        ? unsent('invalid-completion-policy')
        : this.interactGroundItem(target as NearbyGroundItem, option, signal);
    return this.interactLocation(target as NearbyLocation, option, signal, policy);
  }

  /** Walks beside a currently observed location, requests one option and reports evidence. */
  private async interactLocation(
    target: NearbyLocation,
    option: number,
    signal: AbortSignal,
    policy?: InteractionPolicy,
  ): Promise<InteractionOutcome> {
    if (this.state !== 'idle' || this.session.hasUnresolvedMovement())
      return unsent('action-unresolved');
    if (signal.aborted) return unsent('cancelled-before-request');
    const assets = this.walking.staticAssets;
    const listed = this.list();
    const current = listed
      ? listed.find(
          (item) =>
            item.id === target?.id &&
            item.tile.x === target?.tile?.x &&
            item.tile.z === target?.tile?.z &&
            item.tile.level === target?.tile?.level,
        )
      : undefined;
    if (!assets || !current || !current.options.some((item) => item.number === option))
      return unsent('location-or-option-unavailable');
    const scene = this.session.scene();
    const observed = this.session.position();
    if (!scene || observed.status !== 'known' || !scene.ticket.isCurrent())
      return unsent('scene-or-position-unavailable');
    const start = observed.tile;
    if (start.level !== current.tile.level) return unsent('unsupported-level');
    const collision = assets.definitions.get(current.id);
    const swap = current.rotation % 2 === 1;
    const width = collision ? (swap ? collision.length : collision.width) : 1;
    const length = collision ? (swap ? collision.width : collision.length) : 1;
    const localStart = { x: start.x - scene.origin.x, z: start.z - scene.origin.z };
    const anchor = { x: current.tile.x - scene.origin.x, z: current.tile.z - scene.origin.z };
    // A wall location is reached from its own tile; fall back to a rectangle approach only if that
    // tile cannot be routed to.
    const ownTile = wallShapes.has(current.shape)
      ? localStart.x === anchor.x && localStart.z === anchor.z
        ? []
        : (findRoute(scene.grid, localStart, anchor) ?? undefined)
      : undefined;
    const route = ownTile ?? this.approach(scene, localStart, anchor, width, length);
    if (route === undefined) return unsent('no-route-in-scene');
    const corners = route.length ? compressRoute(localStart, route) : [];
    if (corners.length > 24) return unsent('route-exceeds-packet-limit');
    const latest = this.session.position();
    if (
      !scene.ticket.isCurrent() ||
      latest.status !== 'known' ||
      latest.tile.x !== start.x ||
      latest.tile.z !== start.z ||
      latest.tile.level !== start.level
    )
      return unsent('state-changed-before-request');
    const waypoints = corners.map((corner) => ({
      x: corner.x + scene.origin.x,
      z: corner.z + scene.origin.z,
      level: start.level,
    }));
    this.humanInput = false;
    const mainBefore =
      policy?.until === 'main-interface-changed' ? this.session.mainInterface?.() : undefined;
    if (policy?.until === 'main-interface-changed' && mainBefore?.status !== 'known')
      return unsent('main-unavailable');
    if (policy?.until === 'main-interface-changed' && mainBefore?.main)
      return unsent('main-already-open');
    if (policy?.guard) {
      const { messageAfter, item } = policy.guard;
      const messages = this.session.evidence.messages(messageAfter);
      const latest = this.session.evidence.messages(0).messages.at(-1)?.seq ?? 0;
      if (messages.status !== 'known' || messages.missed || messageAfter > latest)
        return unsent('guard-evidence-unavailable');
      if (messages.messages.some((message) => message.text === 'Oh dear you are dead!'))
        return unsent('guard-death-observed');
      if (item) {
        const container = this.session.evidence.container(item.component);
        if (
          container.status !== 'known' ||
          !container.slots.some((slot) => slot.slot === item.slot && slot.item === item.item)
        )
          return unsent('guard-item-unavailable');
      }
    }
    const levelsBefore = policy?.continueLevelUp
      ? this.session.evidence.levelChanges(0)
      : undefined;
    if (
      policy?.continueLevelUp &&
      (levelsBefore?.status !== 'known' || !this.session.continueWoodcuttingLevelUp)
    )
      return unsent('level-up-observation-unavailable');
    const levelCursor = levelsBefore?.events.at(-1)?.seq ?? 0;
    // A chain left open by an earlier interaction must not authorize pages in this one.
    if (policy?.continueLevelUp) this.session.resetLevelUpChain?.();
    const mark = this.session.evidence.mark();
    const journalBefore = this.session.sceneJournal();
    const eventsBefore = journalBefore.status === 'available' ? journalBefore.events.length : null;
    this.state = 'active';
    try {
      await this.session.send(
        start,
        waypoints,
        { x: current.tile.x, z: current.tile.z, id: current.id, option },
        signal,
      );
    } catch {
      this.state = 'unknown';
      return {
        status: 'unknown',
        reason: 'request-outcome-unknown',
        requestSent: true,
        evidence: [],
      };
    }
    const result = await this.observe(
      current,
      mark,
      eventsBefore,
      signal,
      policy ? (evidence) => evidence.some((item) => item.kind === policy.until) : undefined,
      cannotReach,
      mainBefore,
      policy?.continueLevelUp && policy.guard
        ? { levelCursor, messageAfter: policy.guard.messageAfter }
        : undefined,
    );
    this.state =
      result.status === 'completed' || result.reason === 'cannot-reach-reported'
        ? 'idle'
        : 'unknown';
    return result;
  }

  /**
   * Walks to an observed ground item stack and requests one of the client's numbered options for
   * it. It completes only when the item is seen entering the backpack; anything else, such as the
   * stack vanishing, stays unknown with its evidence.
   */
  private async interactGroundItem(
    target: NearbyGroundItem,
    option: number,
    signal: AbortSignal,
  ): Promise<InteractionOutcome> {
    if (this.state !== 'idle' || this.session.hasUnresolvedMovement())
      return unsent('action-unresolved');
    if (signal.aborted) return unsent('cancelled-before-request');
    if (!this.session.groundItems || !this.session.sendGroundItem)
      return unsent('ground-items-unavailable');
    const tile = target?.tile;
    const view = this.session.groundItems();
    if (!Number.isInteger(option) || !this.session.groundOptions?.(target?.item)?.includes(option))
      return unsent('item-or-option-unavailable');
    if (
      view.status !== 'known' ||
      !Number.isSafeInteger(target?.item) ||
      !tile ||
      !view.items.some(
        (item) =>
          item.item === target.item &&
          item.tile.x === tile.x &&
          item.tile.z === tile.z &&
          item.tile.level === tile.level,
      )
    )
      return unsent('ground-item-unavailable');
    const assets = this.walking.staticAssets;
    const scene = this.session.scene();
    const observed = this.session.position();
    if (!assets || !scene || observed.status !== 'known' || !scene.ticket.isCurrent())
      return unsent('scene-or-position-unavailable');
    const start = observed.tile;
    if (start.level !== tile.level) return unsent('unsupported-level');
    const localStart = { x: start.x - scene.origin.x, z: start.z - scene.origin.z };
    const anchor = { x: tile.x - scene.origin.x, z: tile.z - scene.origin.z };
    if (anchor.x < 0 || anchor.x > 63 || anchor.z < 0 || anchor.z > 63)
      return unsent('unsupported-scene-or-destination');
    // Like the ordinary client: path to the exact tile first, and if that fails treat the tile as
    // a one-tile obstacle and walk to a neighbour (for example an item behind a counter).
    const route =
      localStart.x === anchor.x && localStart.z === anchor.z
        ? []
        : (findRoute(scene.grid, localStart, anchor) ??
          this.approach(scene, localStart, anchor, 1, 1, true));
    if (!route) return unsent('no-route-in-scene');
    const corners = route.length ? compressRoute(localStart, route) : [];
    if (corners.length > 24) return unsent('route-exceeds-packet-limit');
    const latest = this.session.position();
    if (
      !scene.ticket.isCurrent() ||
      latest.status !== 'known' ||
      latest.tile.x !== start.x ||
      latest.tile.z !== start.z ||
      latest.tile.level !== start.level
    )
      return unsent('state-changed-before-request');
    const waypoints = corners.map((corner) => ({
      x: corner.x + scene.origin.x,
      z: corner.z + scene.origin.z,
      level: start.level,
    }));
    this.humanInput = false;
    const mark = this.session.evidence.mark();
    this.state = 'active';
    try {
      await this.session.sendGroundItem(
        start,
        waypoints,
        { x: tile.x, z: tile.z, item: target.item, option },
        signal,
      );
    } catch {
      this.state = 'unknown';
      return {
        status: 'unknown',
        reason: 'request-outcome-unknown',
        requestSent: true,
        evidence: [],
      };
    }
    const result = await this.observe(
      { id: target.item, name: '', tile, distance: 0, options: [] },
      mark,
      null,
      signal,
      (evidence) =>
        evidence.some(
          (item) =>
            item.kind === 'inventory' &&
            item.after.item === target.item &&
            (item.before.item !== target.item || item.after.count > item.before.count),
        ),
      // The server's own refusal text ends the interaction, so nothing is left in flight.
      cannotReach,
    );
    this.state =
      result.status === 'completed' || result.reason === 'cannot-reach-reported'
        ? 'idle'
        : 'unknown';
    return result;
  }

  /** Finds the shortest route to a tile edge-adjacent to the footprint; undefined if none. */
  private approach(
    scene: MovementScene,
    start: LocalTile,
    anchor: LocalTile,
    width: number,
    length: number,
    wallAware = false,
  ): readonly LocalTile[] | undefined {
    const inGrid = (tile: LocalTile): boolean =>
      tile.x >= 0 && tile.x < 64 && tile.z >= 0 && tile.z < 64;
    /** Whether a tile lies inside the location's footprint. */
    const inFootprint = (tile: LocalTile): boolean =>
      tile.x >= anchor.x &&
      tile.x < anchor.x + width &&
      tile.z >= anchor.z &&
      tile.z < anchor.z + length;
    /** Whether a free tile shares an edge with the footprint. */
    const adjacent = (tile: LocalTile): boolean =>
      !inFootprint(tile) &&
      [
        { x: tile.x + 1, z: tile.z },
        { x: tile.x - 1, z: tile.z },
        { x: tile.x, z: tile.z + 1 },
        { x: tile.x, z: tile.z - 1 },
      ].some(
        (next) =>
          inFootprint(next) &&
          // A wall between the two tiles means the server does not count the item as reached.
          (!wallAware || !inGrid(next) || hasClearInteractionEdge(scene.grid, tile, next)),
      );
    if (adjacent(start)) return [];
    let best: readonly LocalTile[] | undefined;
    for (let x = anchor.x - 1; x <= anchor.x + width; x++)
      for (let z = anchor.z - 1; z <= anchor.z + length; z++) {
        const tile = { x, z };
        if (x < 0 || x > 63 || z < 0 || z > 63 || !adjacent(tile)) continue;
        const route = findRoute(scene.grid, start, tile);
        if (route && (!best || route.length < best.length)) best = route;
      }
    return best;
  }

  /** Collects evidence until the target changes, effects are observed, or the signal ends. */
  private async observe(
    target: NearbyLocation,
    mark: number,
    eventsBefore: number | null,
    signal: AbortSignal,
    complete?: (evidence: readonly InteractionEvidence[]) => boolean,
    refused?: (evidence: readonly InteractionEvidence[]) => string | null,
    mainBefore?: MainInterfaceView,
    levelUp?: Readonly<{ levelCursor: number; messageAfter: number }>,
  ): Promise<InteractionOutcome> {
    /** Collects the evidence log and target change observed since the request. */
    const build = (): InteractionEvidence[] | null => {
      const events = this.session.evidence.since(mark);
      if (!events) return null;
      const journal = this.session.sceneJournal();
      const extra: InteractionEvidence[] = [];
      if (journal.status === 'available' && eventsBefore !== null) {
        for (const event of journal.events.slice(eventsBefore))
          if (
            event.kind === 'location' &&
            event.change.x === target.tile.x &&
            event.change.z === target.tile.z &&
            event.change.level === target.tile.level &&
            event.change.id !== target.id
          )
            extra.push({
              kind: 'location-changed',
              tile: target.tile,
              before: target.id,
              after: event.change.id,
            });
      }
      if (mainBefore?.status === 'known') {
        const current = this.session.mainInterface?.();
        if (current?.status === 'known' && current.main && !mainBefore.main)
          extra.push({
            kind: 'main-interface-changed',
            before: null,
            after: current.main.id,
          });
      }
      // A climb is seen as the character's own level changing after the request, which a ladder,
      // stair or trapdoor does without changing the location itself.
      const position = this.session.position();
      if (position.status === 'known' && position.tile.level !== target.tile.level)
        extra.push({
          kind: 'level-changed',
          before: target.tile.level,
          after: position.tile.level,
        });
      return [...events, ...extra];
    };
    /** Whether the observed evidence meets a declared completion criterion. */
    const done = (evidence: readonly InteractionEvidence[]): boolean =>
      complete !== undefined
        ? complete(evidence)
        : evidence.some(
            (item) => item.kind === 'location-changed' || item.kind === 'level-changed',
          ) ||
          (evidence.some((item) => item.kind === 'experience' && item.after > item.before) &&
            evidence.some(
              (item) =>
                item.kind === 'inventory' &&
                item.after.item !== null &&
                (item.before.item !== item.after.item || item.after.count > item.before.count),
            ));
    let last: readonly InteractionEvidence[] = [];
    let levelCursor = levelUp?.levelCursor ?? 0;
    // A fresh level change is followed by its page about a tick later; completion waits briefly.
    let unsettled = false;
    let waitPolls = 0;
    while (true) {
      if (this.humanInput)
        return {
          status: 'unknown',
          reason: 'human-input-observed',
          requestSent: true,
          evidence: last,
        };
      const evidence = build();
      if (evidence) last = evidence;
      else return { status: 'unknown', reason: 'evidence-lost', requestSent: true, evidence: last };
      // Death invalidates the original activity even if unrelated progress was also observed.
      // Keep the sent request uncertain; a message does not prove the server action's outcome.
      if (evidence.some((item) => item.kind === 'message' && item.text === 'Oh dear you are dead!'))
        return { status: 'unknown', reason: 'death-observed', requestSent: true, evidence };
      if (levelUp) {
        const changes = this.session.evidence.levelChanges(levelCursor);
        if (changes.status !== 'known' || changes.missed)
          return { status: 'unknown', reason: 'level-evidence-lost', requestSent: true, evidence };
        const increase = changes.events.find(
          (change) => change.skill === 8 && change.after > change.before,
        );
        const chainOpen = this.session.levelUpChainOpen?.() ?? false;
        if (increase || chainOpen) {
          const continuation = await this.session.continueWoodcuttingLevelUp?.(
            signal,
            levelUp.messageAfter,
          );
          if (continuation === 'unknown')
            return {
              status: 'unknown',
              reason: 'level-up-continuation-unknown',
              requestSent: true,
              evidence,
            };
          if (continuation === 'continued') {
            if (increase) levelCursor = increase.seq;
            unsettled = false;
            waitPolls = 0;
            continue;
          }
          if (chainOpen) {
            // A chain page that cannot be continued must not hold the interaction forever.
            if (++waitPolls > 40)
              return {
                status: 'unknown',
                reason: 'level-up-chain-unsettled',
                requestSent: true,
                evidence,
              };
          } else if (increase) {
            unsettled = true;
            // No page opened in about three seconds: stop holding; a late page is the script's.
            if (++waitPolls > 12) {
              levelCursor = increase.seq;
              unsettled = false;
              waitPolls = 0;
            }
          }
        }
      }
      // An open level-up chain, or a fresh level change still awaiting its page, finishes first.
      if (done(evidence) && !(levelUp && (this.session.levelUpChainOpen?.() || unsettled)))
        return { status: 'completed', reason: 'outcome-observed', requestSent: true, evidence };
      const refusal = refused?.(evidence) ?? null;
      if (refusal) return { status: 'unknown', reason: refusal, requestSent: true, evidence };
      if (this.session.position().status === 'stale')
        return { status: 'unknown', reason: 'session-lost', requestSent: true, evidence };
      if (signal.aborted)
        return {
          status: 'unknown',
          reason: 'deadline-or-cancellation',
          requestSent: true,
          evidence,
        };
      await new Promise<void>((resolve) => {
        const finish = (): void => {
          clearTimeout(timer);
          signal.removeEventListener('abort', finish);
          resolve();
        };
        const timer = setTimeout(finish, pollMs);
        signal.addEventListener('abort', finish, { once: true });
      });
    }
  }
}
