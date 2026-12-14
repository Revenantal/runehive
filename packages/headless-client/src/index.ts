import type { Duplex } from 'node:stream';
import { openSession } from './session/client-session.ts';
import { SocketTransport } from './session/socket-transport.ts';
import type { SessionTransport } from './session/client-session.ts';
import type { SessionLoginInputs } from './session/login-session.ts';
import type { PositionObservation, Tile } from './state/position.ts';
import { HostWalking, describeWalk } from './session/host-walking.ts';
import type { WalkOutcome } from './session/host-walking.ts';
import type { ClientAssetSource } from './navigation/client-assets.ts';
import type { ClientSession } from './session/client-session.ts';
import { HostInteraction } from './session/host-interaction.ts';
import { createLocalJourneyOperations } from './navigation/local-journey.ts';
import type { JourneyStep } from './navigation/journey-runner.ts';
import { validateHumanPacket } from './protocol/human-input.ts';
import type { HumanInputPacket } from './protocol/human-input.ts';
import type { EvidenceEvent } from './state/evidence.ts';
import { BACKPACK_COMPONENT, WORN_COMPONENT } from './state/evidence.ts';
import { loadInterfaceComponents } from './interface/components.ts';
import { HostDialogue } from './session/host-dialogue.ts';
import type {
  DialogueOutcome,
  HeldItemTarget,
  InventoryTarget,
  MainButtonOutcome,
  MainButtonTarget,
  NpcTarget,
  RunModeOutcome,
  ContainerTarget,
  ContainersView,
} from './session/host-dialogue.ts';
import type { DialogueView, InterfacesView, MainInterfaceView } from './state/interfaces.ts';
import type { GroundItemsView } from './state/ground-items.ts';
import type { NpcsView } from './state/npcs.ts';
import type {
  ContainerView,
  MessagesView,
  LevelChangesView,
  RunEnergyView,
  RunModeView,
  SkillsView,
} from './state/evidence.ts';
import { packWord } from './protocol/word-pack.ts';
import type {
  IdleView,
  LocalAnimationView,
  LocalHitmarksView,
  PublicChatView,
} from './state/public-chat-log.ts';
import type {
  InteractionOutcome,
  InteractionPolicy,
  InteractionTarget,
  NearbyLocations,
  NearbyObjects,
  NearbyObjectsFilter,
} from './session/host-interaction.ts';

/** Host-owned transport for one login and its subsequent ordered stream. */
export type HostTransport = SessionTransport;
/** Per-session inputs owned by the host; never pass these to scripts or logs. */
export type HostLoginInputs = SessionLoginInputs;
/** Optional host-granted walking; asset transport stays with the host. */
export type HostSessionOptions = Readonly<{
  walking?: Readonly<{ source: ClientAssetSource }>;
  /** Also grants nearby-location listing and one-at-a-time interaction; requires `walking`. */
  interaction?: boolean;
  /** Host-only resolver of the client's numbered options for a ground item; null if unknown. */
  groundOptions?: (item: number) => readonly number[] | null;
  /** Grants `say`, which sends public chat as an ordinary player. */
  chat?: boolean;
  /** Monotonic millisecond clock for rate limits and observation freshness; defaults to `performance.now`. */
  now?: () => number;
  /**
   * Grants NPC options and dialogue answers. The interface definitions load in the background
   * from this source; until they load, `dialogue()` is `unknown` and the actions are refused.
   */
  dialogue?: Readonly<{
    source: ClientAssetSource;
    /** Host-only option resolver for a currently observed backpack item. */
    inventoryOptions?: (item: number) => readonly number[] | null;
    /** Host-only option resolver for a currently observed NPC type. */
    npcOptions?: (type: number) => readonly number[] | null;
  }>;
}>;
export type {
  InteractionEvidence,
  InteractionPolicy,
  InteractionTarget,
  NearbyGroundItem,
  NearbyObject,
  NearbyObjects,
  InteractionOutcome,
  NearbyLocation,
  NearbyLocations,
} from './session/host-interaction.ts';
export type { ClientAssetSource } from './navigation/client-assets.ts';
export type { WalkOutcome } from './session/host-walking.ts';
export type {
  LevelChangesView,
  ObservedLevelChange,
  RunEnergyView,
  RunModeView,
} from './state/evidence.ts';
/** The shortest gap between two messages one script may send. */
const sayIntervalMs = 1200;
/** Whether a public chat message was written; `sent` is not proof it was seen. */
export type SayOutcome = Readonly<{
  status: 'sent' | 'unknown';
  reason: string;
  requestSent: boolean;
}>;
/** A capability view containing no credentials or lifecycle authority. `walkTo` exists only if the host enabled walking. */
export type PlayerView = Readonly<{
  position: () => PositionObservation;
  /** The backpack and worn items last reported by the server, each with its freshness. */
  inventory: () => Readonly<{ backpack: ContainerView; worn: ContainerView }>;
  /** Skill levels and experience last reported by the server, with freshness. */
  skills: () => SkillsView;
  /** Observed base-level changes after a session-local sequence number. */
  levelChanges: (after?: number) => LevelChangesView;
  /** The server-reported whole-percent energy display, not exact energy or run mode. */
  runEnergy: () => RunEnergyView;
  /** The server's persistent walk or run setting, not whether the character is moving. */
  runMode: () => RunModeView;
  /** Game messages the server sent after a sequence number (default: all recent ones). */
  messages: (after?: number) => MessagesView;
  /** Public chat other players (and this character) said, as the graphical client would show it. Untrusted text. */
  publicChat: (after?: number) => PublicChatView;
  /** Conservative activity evidence; unknown does not mean the character is idle. */
  isIdle: () => IdleView;
  /** The last explicit local animation instruction, not a current activity or idle state. */
  localAnimation: () => LocalAnimationView;
  /** Recent local hitmarks, without attributing their cause. */
  localHitmarks: (after?: number) => LocalHitmarksView;
  /** The NPCs the server last reported in view, each with its server type id and tile. */
  npcs: () => NpcsView;
  /** Items lying on the ground in the zones the server keeps in sync with the character. */
  groundItems: () => GroundItemsView;
  /** Which interfaces the server has open (main, side, chat, overlay). */
  interfaces: () => InterfacesView;
  /** The open main interface's observed components and layout. */
  mainInterface: () => MainInterfaceView;
  /** The open dialogue page: speaker, lines, whether it can continue, and any options. */
  dialogue: () => DialogueView;
  /** Sends an offered NPC option and waits for the requested supported observation. */
  interactNpc?: (
    target: NpcTarget,
    option: number,
    signal: AbortSignal,
    policy?: Readonly<{ until: 'main-interface-changed' }>,
  ) => Promise<DialogueOutcome>;
  /** Presses the open page's continue button; completes when the page changes. */
  continueDialogue?: (
    signal: AbortSignal,
    expected?: Readonly<{
      page: number;
      interfaceId: number;
      speaker: 'none';
      choices: null;
      messageAfter?: number;
    }>,
  ) => Promise<DialogueOutcome>;
  /** Presses option `number` (from 1) on the open page; completes when the page changes. */
  chooseDialogue?: (
    number: number,
    signal: AbortSignal,
    expected?: Readonly<{ page: number; text: string; messageAfter?: number }>,
  ) => Promise<DialogueOutcome>;
  /** Selects Item or Note withdrawals in the recognized open bank. */
  setBankMode?: (mode: 'item' | 'note', signal: AbortSignal) => Promise<MainButtonOutcome>;
  /** Requests the persistent walk or run setting; refused unless the server's controls tab and state are observed. */
  setRunMode?: (mode: 'walk' | 'run', signal: AbortSignal) => Promise<RunModeOutcome>;
  /** Item grids in the open main interface, with only clickable occupied slots. */
  containers?: () => ContainersView;
  /** Scrolls the layer around an observed grid locally, as the client's scrollbar would. */
  scrollContainer?: (component: number, offset: number) => number | null;
  /** Requests a numbered option on an observed, clickable grid slot. */
  interactContainer?: (
    target: ContainerTarget,
    signal: AbortSignal,
    guard?: Readonly<{ messageAfter: number }>,
  ) => Promise<MainButtonOutcome>;
  /** Withdraws a count using an observed Withdraw-X option and fresh prompt. */
  withdrawX?: (
    target: ContainerTarget,
    count: number,
    signal: AbortSignal,
    guard?: Readonly<{ messageAfter: number }>,
  ) => Promise<MainButtonOutcome>;
  /** Presses one observed main-interface button against an exact snapshot. */
  pressMainButton?: (target: MainButtonTarget, signal: AbortSignal) => Promise<MainButtonOutcome>;
  /** Requests an observed backpack item's validated menu option. */
  interactInventory?: (target: InventoryTarget, signal: AbortSignal) => Promise<MainButtonOutcome>;
  /** Uses one currently observed backpack item on another. */
  useInventoryOnInventory?: (
    source: HeldItemTarget,
    target: HeldItemTarget,
    signal: AbortSignal,
    guard?: Readonly<{ messageAfter: number }>,
  ) => Promise<MainButtonOutcome>;
  /** Sends one public chat message (at most 80 supported characters). */
  say?: (text: string, signal: AbortSignal) => Promise<SayOutcome>;
  walkTo?: (destination: Tile, signal: AbortSignal) => Promise<WalkOutcome>;
  nearbyLocations?: () => NearbyLocations;
  /** Lists observed locations and ground items together, each with its tile and options. */
  nearbyObjects?: (filter?: NearbyObjectsFilter) => NearbyObjects;
  /** Performs one option on a location or ground item from `nearbyObjects`. */
  interact?: (
    target: InteractionTarget,
    option: number,
    signal: AbortSignal,
    policy?: InteractionPolicy,
  ) => Promise<InteractionOutcome>;
}>;
/** Session lifecycle authority retained by the trusted host. */
export type HostSession = Readonly<{
  player: PlayerView;
  /** Host-only backpack packet revision, for conservative development-operation settlement. */
  backpackSnapshot: () => ContainerView & Readonly<{ revision: number; changes: number }>;
  /** Host-only next-step plan; action admission and execution remain separate. */
  planLocalJourney: (destination: Tile, interaction?: boolean) => JourneyStep;
  prepareWalking: (signal: AbortSignal) => Promise<Readonly<{ status: 'ready' | 'unavailable' }>>;
  /** True when the character is in a different 64-tile region than the loaded walking assets. */
  walkingAssetsStale: () => boolean;
  keepAlive: (signal: AbortSignal) => Promise<void>;
  requestLogout: (signal: AbortSignal) => Promise<Readonly<{ status: 'closed' | 'unknown' }>>;
  /** Sends a person's validated packets; refuses anything outside the intent allow-list. */
  sendHumanInput: (
    packets: readonly HumanInputPacket[],
    signal: AbortSignal,
  ) => Promise<Readonly<{ status: 'sent' | 'refused' }>>;
  /**
   * Returns the evidence (messages, experience and slot changes) received since the previous
   * call, or null once the log was lost or overflowed. Host-only: for the monitor, never scripts.
   */
  drainEvidence: () => readonly EvidenceEvent[] | null;
  close: () => void;
}>;
/** One ordinary-player login result without credential material. */
export type HostLoginResult =
  | Readonly<{ status: 'accepted'; session: HostSession }>
  | Readonly<{ status: 'rejected'; code: number }>
  | Readonly<{ status: 'elevated-permission' }>;
export type { HumanInputPacket } from './protocol/human-input.ts';
export type {
  DialogueOutcome,
  HeldItemTarget,
  InventoryTarget,
  MainButtonOutcome,
  MainButtonTarget,
  NpcTarget,
  RunModeOutcome,
  ContainerTarget,
  ContainersView,
  ContainerSlot,
  ObservedContainer,
} from './session/host-dialogue.ts';
export type {
  DialogueChoice,
  DialoguePage,
  DialogueSpeaker,
  DialogueView,
  InterfacesView,
  MainInterfaceComponent,
  MainInterfaceView,
  OpenInterfaces,
} from './state/interfaces.ts';
export type { GroundItemsView, ObservedGroundItem } from './state/ground-items.ts';
export type { NpcsView, ObservedNpc } from './state/npcs.ts';
export type {
  ContainerView,
  EvidenceEvent,
  Freshness,
  MessagesView,
  ObservedMessage,
  ObservedSkill,
  ObservedSlot,
  SkillsView,
} from './state/evidence.ts';
export type {
  IdleView,
  LocalAnimationView,
  LocalHitmarksView,
  ObservedPublicChat,
  PublicChatView,
} from './state/public-chat-log.ts';
export type { PositionObservation, Tile } from './state/position.ts';

/** Transfers a Node duplex stream to a host-owned session transport. */
export function createHostTransport(socket: Duplex): HostTransport {
  return new SocketTransport(socket);
}

/** Opens one ordinary-player session; transport, credentials and deadlines remain host-owned. */
export async function openHostSession(
  transport: HostTransport,
  inputs: HostLoginInputs,
  signal: AbortSignal,
  options: HostSessionOptions = {},
): Promise<HostLoginResult> {
  try {
    const walking = options.walking
      ? new HostWalking(options.walking.source, inputs.checksums)
      : null;
    let internalRef: ClientSession | null = null;
    const result = await openSession(
      transport,
      inputs,
      signal,
      walking
        ? (freshness) => (internalRef ? walking.scene(freshness, internalRef) : null)
        : undefined,
      undefined,
      options.now ?? (() => performance.now()),
    );
    if (result.status !== 'accepted') return result;
    const internal = result.session;
    internalRef = internal;
    let dialogue: HostDialogue | null = null;
    let lastSay = -Infinity;
    const interaction =
      walking && options.interaction
        ? new HostInteraction(walking, {
            position: () => internal.position(),
            sceneJournal: () => internal.sceneJournal(),
            mainInterface: () => internal.interfaceState.mainInterface(),
            ...(options.dialogue && {
              levelUpChainOpen: () => Boolean(dialogue?.levelUpChainOpen),
              resetLevelUpChain: () => dialogue?.resetLevelUpChain(),
              continueWoodcuttingLevelUp: (signal: AbortSignal, messageAfter: number) =>
                dialogue
                  ? dialogue.continueWoodcuttingLevelUp(signal, messageAfter)
                  : Promise.resolve('unknown' as const),
            }),
            evidence: internal.evidence,
            scene: () => internal.captureScene(),
            hasUnresolvedMovement: () =>
              internal.hasBlockingMovement() || Boolean(dialogue?.mainActionUnresolved),
            send: (start, waypoints, request, deadline) =>
              internal.sendInteraction(start, waypoints, request, deadline),
            groundItems: () => internal.groundItems(),
            groundOptions: (item) => options.groundOptions?.(item) ?? null,
            sendGroundItem: (start, waypoints, request, deadline) =>
              internal.sendGroundItem(start, waypoints, request, deadline),
          })
        : null;
    dialogue = options.dialogue
      ? new HostDialogue(
          {
            npcs: () => internal.npcs(),
            inventory: () => internal.evidence.container(BACKPACK_COMPONENT),
            messages: (after: number) => internal.evidence.messages(after),
            inventoryOptions: (item) => options.dialogue?.inventoryOptions?.(item) ?? null,
            npcOptions: (type) => options.dialogue?.npcOptions?.(type) ?? null,
            runMode: () => internal.evidence.runMode(),
            bankMode: () => internal.bankModeEvidence.latestReport(),
            countPrompt: () => internal.countPrompt(),
            container: (component: number) => internal.evidence.container(component),
            runEnergy: () => internal.evidence.runEnergy(),
            controlsTabAssigned: () => internal.evidence.controlsTabAssigned(),
            hasUnresolvedMovement: () =>
              internal.hasBlockingMovement() || Boolean(interaction?.unresolved),
            hasUnresolvedWalking: () => internal.hasBlockingMovement(),
            send: (build, deadline) => internal.sendIntent(build, deadline),
          },
          internal.interfaceState,
        )
      : null;
    const loading = new AbortController();
    if (options.dialogue) {
      // Definitions load in the background; failure only leaves dialogue unknown.
      loadInterfaceComponents(
        options.dialogue.source,
        inputs.checksums,
        AbortSignal.any([loading.signal, AbortSignal.timeout(60000)]),
      ).then(
        (loaded) => internal.interfaceState.setLoadedComponents(loaded),
        () => undefined,
      );
    }
    internal.onHumanInput(() => {
      interaction?.noteHumanInput();
      dialogue?.noteHumanInput();
    });
    const player: PlayerView = Object.freeze({
      position: () => internal.position(),
      inventory: () => ({
        backpack: internal.evidence.container(BACKPACK_COMPONENT),
        worn: internal.evidence.container(WORN_COMPONENT),
      }),
      skills: () => internal.evidence.skills(),
      levelChanges: (after = 0) => internal.evidence.levelChanges(after),
      runEnergy: () => internal.evidence.runEnergy(),
      runMode: () => internal.evidence.runMode(),
      npcs: () => internal.npcs(),
      groundItems: () => internal.groundItems(),
      interfaces: () => internal.interfaceState.interfaces(),
      mainInterface: () => internal.interfaceState.mainInterface(),
      dialogue: () => internal.interfaceState.dialogue(),
      ...(dialogue
        ? {
            interactNpc: (
              target: NpcTarget,
              option: number,
              deadline: AbortSignal,
              policy?: Readonly<{ until: 'main-interface-changed' }>,
            ) => dialogue.interactNpc(target, option, deadline, policy),
            continueDialogue: (
              deadline: AbortSignal,
              expected?: Readonly<{
                page: number;
                interfaceId: number;
                speaker: 'none';
                choices: null;
              }>,
            ) => dialogue.continueDialogue(deadline, expected),
            chooseDialogue: (
              number: number,
              deadline: AbortSignal,
              expected?: Readonly<{ page: number; text: string; messageAfter?: number }>,
            ) => dialogue.chooseDialogue(number, deadline, expected),
            pressMainButton: (target: MainButtonTarget, deadline: AbortSignal) =>
              dialogue.pressMainButton(target, deadline),
            setRunMode: (mode: 'walk' | 'run', deadline: AbortSignal) =>
              dialogue.setRunMode(mode, deadline),
            setBankMode: (mode: 'item' | 'note', deadline: AbortSignal) =>
              dialogue.setBankMode(mode, deadline),
            containers: () => dialogue.containers(),
            scrollContainer: (component: number, offset: number) =>
              dialogue.scrollContainer(component, offset),
            interactContainer: (
              target: ContainerTarget,
              deadline: AbortSignal,
              guard?: Readonly<{ messageAfter: number }>,
            ) => dialogue.interactContainer(target, deadline, guard),
            withdrawX: (
              target: ContainerTarget,
              count: number,
              deadline: AbortSignal,
              guard?: Readonly<{ messageAfter: number }>,
            ) => dialogue.withdrawX(target, count, deadline, guard),
            interactInventory: (target: InventoryTarget, deadline: AbortSignal) =>
              dialogue.interactInventory(target, deadline),
            useInventoryOnInventory: (
              source: HeldItemTarget,
              target: HeldItemTarget,
              deadline: AbortSignal,
              guard?: Readonly<{ messageAfter: number }>,
            ) => dialogue.useInventoryOnInventory(source, target, deadline, guard),
          }
        : {}),
      messages: (after?: number) =>
        internal.evidence.messages(
          typeof after === 'number' && Number.isSafeInteger(after) && after > 0 ? after : 0,
        ),
      isIdle: () => internal.isIdle(),
      localAnimation: () => internal.localAnimation(),
      localHitmarks: (after?: number) =>
        internal.localHitmarks(
          typeof after === 'number' && Number.isSafeInteger(after) && after > 0 ? after : 0,
        ),
      publicChat: (after?: number) =>
        internal.publicChat(
          typeof after === 'number' && Number.isSafeInteger(after) && after > 0 ? after : 0,
        ),
      ...(options.chat
        ? {
            say: async (text: string, deadline: AbortSignal): Promise<SayOutcome> => {
              const now = (options.now ?? (() => performance.now()))();
              if (now - lastSay < sayIntervalMs)
                return { status: 'unknown', reason: 'rate-limited', requestSent: false };
              try {
                packWord(text);
              } catch {
                return { status: 'unknown', reason: 'invalid-text', requestSent: false };
              }
              lastSay = now;
              try {
                const written = await internal.sayPublic(text, deadline);
                return written === 'sent'
                  ? { status: 'sent', reason: 'written', requestSent: true }
                  : { status: 'unknown', reason: 'write-failed', requestSent: true };
              } catch {
                return { status: 'unknown', reason: 'session-busy', requestSent: false };
              }
            },
          }
        : {}),
      ...(walking
        ? {
            walkTo: async (destination: Tile, deadline: AbortSignal) =>
              !walking.prepared
                ? describeWalk({ status: 'unknown', reason: 'walking-not-prepared' })
                : interaction?.unresolved || dialogue?.mainActionUnresolved
                  ? describeWalk({ status: 'unknown', reason: 'action-unresolved' })
                  : describeWalk(
                      await internal.moveTo(
                        destination,
                        deadline,
                        (destination as { handoffWithin?: number } | null)?.handoffWithin ?? 0,
                      ),
                    ),
          }
        : {}),
      ...(interaction
        ? {
            nearbyLocations: () => interaction.nearby(),
            nearbyObjects: (filter?: NearbyObjectsFilter) => interaction.nearbyObjects(filter),
            interact: (
              target: InteractionTarget,
              option: number,
              deadline: AbortSignal,
              policy?: InteractionPolicy,
            ) => interaction.interact(target, option, deadline, policy),
          }
        : {}),
    });
    const localJourney =
      walking && interaction && player.walkTo && player.interact
        ? createLocalJourneyOperations({
            position: () => internal.position(),
            scene: () => internal.captureScene(),
            journal: () => internal.sceneJournal(),
            assets: () => walking.staticAssets,
            nearbyLocations: () => interaction.nearby(),
            walkTo: player.walkTo,
            interact: player.interact,
          })
        : null;
    let evidenceMark = internal.evidence.mark();
    const session: HostSession = Object.freeze({
      player,
      backpackSnapshot: () => internal.evidence.containerSnapshot(BACKPACK_COMPONENT),
      planLocalJourney: (destination: Tile, interaction = false) =>
        localJourney?.plan(destination, interaction) ?? {
          kind: 'unavailable' as const,
          reason: 'navigation-not-granted',
        },
      prepareWalking: async (deadline: AbortSignal) =>
        walking && (await walking.prepare(internal.position(), deadline))
          ? { status: 'ready' as const }
          : { status: 'unavailable' as const },
      walkingAssetsStale: () => {
        const position = internal.position();
        return (
          walking !== null &&
          walking.prepared &&
          position.status === 'known' &&
          walking.preparedRegion !==
            `${Math.floor(position.tile.x / 64)},${Math.floor(position.tile.z / 64)}`
        );
      },
      keepAlive: async (deadline: AbortSignal) => {
        try {
          await internal.keepAlive(deadline);
        } catch {
          throw new Error('KEEPALIVE_FAILED');
        }
      },
      requestLogout: (deadline: AbortSignal) =>
        dialogue?.mainActionUnresolved
          ? Promise.resolve({ status: 'unknown' as const })
          : internal.requestLogout(deadline),
      sendHumanInput: async (packets: readonly HumanInputPacket[], deadline: AbortSignal) => {
        if (packets.length === 0 || !packets.every((packet) => validateHumanPacket(packet)))
          return { status: 'refused' as const };
        await internal.sendHumanInput(packets, deadline);
        return { status: 'sent' as const };
      },
      drainEvidence: () => {
        const events = internal.evidence.since(evidenceMark);
        evidenceMark = internal.evidence.mark();
        return events;
      },
      close: () => {
        loading.abort();
        internal.close();
      },
    });
    return { status: 'accepted', session };
  } catch {
    try {
      transport.close();
    } catch {
      // The host transport failed while closing; do not expose its error text.
    }
    throw new Error('HOST_SESSION_FAILED');
  }
}
