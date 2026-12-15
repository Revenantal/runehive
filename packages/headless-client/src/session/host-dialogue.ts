import {
  encodeButton,
  encodeCountDialog,
  encodeContinue,
  encodeHeldOption,
  encodeHeldUse,
  encodeInventoryButton,
  encodeNpcOption,
} from '../protocol/intent.ts';
import {
  BACKPACK_COMPONENT,
  RUN_BUTTON_COMPONENT,
  WALK_BUTTON_COMPONENT,
} from '../state/evidence.ts';
import type {
  ContainerView,
  Freshness,
  MessagesView,
  RunEnergyView,
  RunModeView,
} from '../state/evidence.ts';
import type { OpcodeCipher } from '../protocol/packet-stream.ts';
import type {
  DialoguePage,
  DialogueView,
  InterfaceTracker,
  MainInterfaceView,
} from '../state/interfaces.ts';
import type { NpcsView } from '../state/npcs.ts';

/** An NPC as the script saw it: its index and type must still match what the server reports. */
export type NpcTarget = Readonly<{ index: number; type: number }>;
/** The result of one NPC or dialogue request, saying whether anything may have been sent. */
export type DialogueOutcome = Readonly<{
  status: 'completed' | 'unknown';
  reason: string;
  requestSent: boolean;
  /** The dialogue page open when the call returned, or null. */
  page: DialoguePage | null;
}>;

/** An explicitly observed button in a particular main-interface snapshot. */
export type InventoryTarget = Readonly<{ slot: number; item: number; option: number }>;
/** An observed backpack slot and item, revalidated immediately before use. */
export type HeldItemTarget = Readonly<{ slot: number; item: number }>;
export type MainButtonTarget = Readonly<{
  interfaceId: number;
  revision: number;
  component: number;
}>;
/** An interface action outcome; a changed view is evidence, not proof of correctness. */
export type MainButtonOutcome = Readonly<{
  status: 'completed' | 'unknown';
  reason: string;
  requestSent: boolean;
  view: MainInterfaceView;
}>;

/** The result of one run-mode request; a changed setting is evidence, not proof of causation. */
export type RunModeOutcome = Readonly<{
  status: 'completed' | 'unknown';
  reason: string;
  requestSent: boolean;
  runMode: RunModeView;
}>;

/** One occupied, currently clickable slot of an item grid in the open main interface. */
export type ContainerSlot = Readonly<{ slot: number; item: number; count: number }>;
/** An item grid with the slots a player could click at the current local scroll positions. */
export type ObservedContainer = Readonly<{
  component: number;
  /** The grid's slot count; slots outside `slots` may be empty, scrolled away or covered. */
  total: number;
  /** The grid's own numbered options, for example a bank's withdraw amounts. */
  options: readonly Readonly<{ number: number; label: string }>[];
  slots: readonly ContainerSlot[];
  /** The enclosing scrollable layer's local offset and limit in pixels, or null if unscrolled. */
  scroll: Readonly<{ offset: number; limit: number }> | null;
}>;
/** The open main interface's item grids; hidden slots are withheld, not reported as empty. */
export type ContainersView = Readonly<{
  status: Freshness;
  interfaceId: number | null;
  revision: number;
  containers: readonly ObservedContainer[];
}>;
/** An observed grid slot and the numbered option to request on it. */
export type ContainerTarget = Readonly<{
  component: number;
  slot: number;
  item: number;
  option: number;
}>;

/** Session pieces the actions need; none expose credentials or lifecycle control. */
export type DialogueSession = Readonly<{
  container?(component: number): ContainerView;
  countPrompt?(): Readonly<{ sequence: number; open: boolean; fresh: boolean }>;
  runMode?(): RunModeView;
  runEnergy?(): RunEnergyView;
  controlsTabAssigned?(): boolean;
  bankMode?(): Readonly<{ mode: 'item' | 'note'; sequence: number; generation: number }> | null;
  npcs(): NpcsView;
  npcOptions?(type: number): readonly number[] | null;
  inventory?(): ContainerView;
  messages?(after: number): MessagesView;
  inventoryOptions?(item: number): readonly number[] | null;
  hasUnresolvedMovement(): boolean;
  /** Movement-only gate for the owning composite interaction, never a general bypass. */
  hasUnresolvedWalking?(): boolean;
  send(build: (cipher: OpcodeCipher) => Uint8Array, signal: AbortSignal): Promise<void>;
}>;
const pollMs = 100;
/** Object and message boxes in the pinned revision, used for level-up unlock pages. */
const levelUpUnlockInterfaces: ReadonlySet<number> = new Set([306, 356, 359, 363, 368, 374]);
/** The most consecutive level-up and unlock pages one chain may continue. */
const maxLevelUpChain = 6;

/** Performs NPC options and dialogue answers, one at a time, reporting only what it observed. */
export class HostDialogue {
  private readonly session: DialogueSession;
  private readonly tracker: InterfaceTracker;
  private busy = false;
  private humanInput = false;
  private choicePage = -1;
  private mainUnresolved = false;
  private levelChain = 0;

  /** Blocks other bot actions while an interface button outcome is unresolved. */
  get mainActionUnresolved(): boolean {
    return this.mainUnresolved;
  }

  /** Binds the actions to one session's NPC view and interface tracker. */
  constructor(session: DialogueSession, tracker: InterfaceTracker) {
    this.session = session;
    this.tracker = tracker;
  }

  /** Records that a person acted through this session, so an active request cannot be confirmed. */
  noteHumanInput(): void {
    this.humanInput = true;
  }

  /** Returns the dialogue view. */
  dialogue(): DialogueView {
    return this.tracker.dialogue();
  }

  /** Sends an offered NPC option and waits for the caller's supported observation criterion. */
  async interactNpc(
    target: NpcTarget,
    option: number,
    signal: AbortSignal,
    policy?: Readonly<{ until: 'main-interface-changed' }>,
  ): Promise<DialogueOutcome> {
    const refusal = this.refuse(signal);
    if (refusal) return refusal;
    if (!Number.isInteger(option) || option < 1 || option > 5)
      return this.unsent('option-unavailable');
    const view = this.session.npcs();
    if (view.status !== 'known') return this.unsent('npcs-unavailable');
    const present = view.npcs.some(
      (npc) => target !== null && npc.index === target.index && npc.type === target.type,
    );
    if (!present) return this.unsent('npc-unavailable');
    let options: readonly number[] | null;
    try {
      options = this.session.npcOptions?.(target.type) ?? null;
    } catch {
      options = null;
    }
    if (!Array.isArray(options)) return this.unsent('npc-options-unavailable');
    if (!options.includes(option)) return this.unsent('option-unavailable');
    if (
      policy !== undefined &&
      (!policy ||
        typeof policy !== 'object' ||
        Object.keys(policy).join(',') !== 'until' ||
        policy.until !== 'main-interface-changed')
    )
      return this.unsent('policy-unavailable');
    const before = this.tracker.dialogue().page?.page ?? 0;
    const main = this.tracker.mainInterface();
    if (policy && main.status !== 'known') return this.unsent('main-unavailable');
    this.mainUnresolved = true;
    const outcome = await this.run(
      (cipher) => encodeNpcOption(cipher, target.index, option),
      signal,
      () => {
        if (policy) {
          const current = this.tracker.mainInterface();
          if (
            current.status === 'known' &&
            current.main &&
            (!main.main ||
              current.main.id !== main.main.id ||
              current.main.revision !== main.main.revision)
          )
            return 'main-interface-changed';
          return null;
        }
        const page = this.tracker.dialogue().page;
        return page && page.page !== before ? 'dialogue-opened' : null;
      },
      () => undefined,
    );
    if (outcome.status === 'completed') this.mainUnresolved = false;
    return outcome;
  }

  /** Presses the open page's single continue button once and waits for the page to change. */
  async continueDialogue(
    signal: AbortSignal,
    expected?: Readonly<{
      page: number;
      interfaceId: number;
      speaker: 'none';
      choices: null;
      messageAfter?: number;
    }>,
  ): Promise<DialogueOutcome> {
    const refusal = this.refuse(signal);
    if (refusal) return refusal;
    const page = this.tracker.dialogue().page;
    const component = this.tracker.continueComponent();
    if (!page || component === null) return this.unsent('continue-unavailable');
    if (
      expected &&
      (page.page !== expected.page ||
        page.interfaceId !== expected.interfaceId ||
        page.speaker.kind !== expected.speaker ||
        page.choices !== expected.choices)
    )
      return this.unsent('continue-changed');
    const guardFailure = this.messageGuard(expected?.messageAfter);
    if (guardFailure) return this.unsent(guardFailure);
    return this.run(
      (cipher) => encodeContinue(cipher, component),
      signal,
      () => this.changedFrom(page.page),
      () => this.tracker.markContinued(),
      expected?.messageAfter,
    );
  }

  /** Forgets a chain left open by an earlier interaction. */
  resetLevelUpChain(): void {
    this.levelChain = 0;
  }

  /** Whether a continued level-up page may still be followed by its unlock pages. */
  get levelUpChainOpen(): boolean {
    return this.levelChain > 0;
  }

  /**
   * Continues only the observed pinned woodcutting level-up page inside its owning interaction,
   * and then the plain unlock pages (object or message boxes) that directly follow it. A page
   * outside that exact chain ends the chain and is left untouched.
   */
  async continueWoodcuttingLevelUp(
    signal: AbortSignal,
    messageAfter: number,
  ): Promise<'none' | 'continued' | 'unknown'> {
    const view = this.tracker.dialogue();
    if (view.status !== 'known') return 'unknown';
    const page = view.page;
    if (!page) {
      this.levelChain = 0;
      return 'none';
    }
    const first = page.interfaceId === 4272;
    const unlock = this.levelChain > 0 && levelUpUnlockInterfaces.has(page.interfaceId);
    if (!(first || unlock)) {
      this.levelChain = 0;
      return 'none';
    }
    // The same page reports it cannot continue once pressed; keep the chain until a new page opens.
    if (page.speaker.kind !== 'none' || page.choices !== null || !page.canContinue) return 'none';
    if (this.levelChain >= maxLevelUpChain) return 'unknown';
    const component = this.tracker.continueComponent();
    if (
      component === null ||
      signal.aborted ||
      this.busy ||
      this.mainUnresolved ||
      !this.session.hasUnresolvedWalking ||
      this.session.hasUnresolvedWalking() ||
      this.messageGuard(messageAfter)
    )
      return 'unknown';
    // Mark before the send: a thrown send still may have reached the server and must never replay.
    this.tracker.markContinued();
    const result = await this.run(
      (cipher) => encodeContinue(cipher, component),
      signal,
      () => this.changedFrom(page.page),
      () => undefined,
      messageAfter,
    );
    if (result.status !== 'completed') {
      this.levelChain = 0;
      return 'unknown';
    }
    this.levelChain++;
    return 'continued';
  }

  /** Presses option `number` (from 1) once on the open page and waits for the page to change. */
  async chooseDialogue(
    number: number,
    signal: AbortSignal,
    expected?: Readonly<{ page: number; text: string; messageAfter?: number }>,
  ): Promise<DialogueOutcome> {
    const refusal = this.refuse(signal);
    if (refusal) return refusal;
    const page = this.tracker.dialogue().page;
    const component = this.tracker.choiceComponent(number);
    if (!page || component === null) return this.unsent('choice-unavailable');
    if (
      expected &&
      (page.page !== expected.page ||
        !Array.isArray(page.choices) ||
        !page.choices.some((choice) => choice.number === number && choice.text === expected.text))
    )
      return this.unsent('choice-changed');
    if (this.choicePage === page.page) return this.unsent('choice-already-sent');
    const guardFailure = this.messageGuard(expected?.messageAfter);
    if (guardFailure) return this.unsent(guardFailure);
    return this.run(
      (cipher) => encodeButton(cipher, component),
      signal,
      () => this.changedFrom(page.page),
      () => {
        this.choicePage = page.page;
      },
      expected?.messageAfter,
    );
  }

  /**
   * Requests the persistent walk or run setting with the controls interface's own button, then
   * waits for the server to report the new setting. The button also clears the character's pending
   * action, so the request is refused while any bot action, open page or unresolved movement exists.
   */
  async setRunMode(mode: 'walk' | 'run', signal: AbortSignal): Promise<RunModeOutcome> {
    const view = (): RunModeView => this.session.runMode?.() ?? { status: 'unknown', mode: null };
    const outcome = (
      status: 'completed' | 'unknown',
      reason: string,
      requestSent: boolean,
    ): RunModeOutcome => ({ status, reason, requestSent, runMode: view() });
    if (mode !== 'walk' && mode !== 'run') return outcome('unknown', 'invalid-mode', false);
    const refusal = this.refuse(signal);
    if (refusal) return outcome(refusal.status, refusal.reason, false);
    const current = view();
    if (current.status !== 'known') return outcome('unknown', 'run-mode-unavailable', false);
    if (current.mode === mode) return outcome('unknown', 'already-set', false);
    if (!this.session.controlsTabAssigned?.())
      return outcome('unknown', 'controls-unavailable', false);
    if (this.tracker.dialogue().page !== null) return outcome('unknown', 'dialogue-open', false);
    const main = this.tracker.mainInterface();
    const open = this.tracker.interfaces();
    if (main.status !== 'known' || main.main || open.status !== 'known' || open.open.side !== null)
      return outcome('unknown', 'interface-open', false);
    if (mode === 'run') {
      const energy = this.session.runEnergy?.();
      if (!energy || energy.status !== 'known' || energy.percent === null)
        return outcome('unknown', 'energy-unavailable', false);
      if (energy.percent < 1) return outcome('unknown', 'insufficient-energy', false);
    }
    const component = mode === 'run' ? RUN_BUTTON_COMPONENT : WALK_BUTTON_COMPONENT;
    this.mainUnresolved = true;
    const result = await this.run(
      (cipher) => encodeButton(cipher, component),
      signal,
      () => (view().status === 'known' && view().mode === mode ? 'run-mode-observed' : null),
      () => undefined,
    );
    if (result.status === 'completed') this.mainUnresolved = false;
    return outcome(result.status, result.reason, result.requestSent);
  }

  /** Selects the witnessed bank withdrawal mode and waits for a later server report. */
  async setBankMode(mode: 'item' | 'note', signal: AbortSignal): Promise<MainButtonOutcome> {
    const outcome = (status: 'completed' | 'unknown', reason: string, requestSent: boolean) => ({
      status,
      reason,
      requestSent,
      view: this.tracker.mainInterface(),
    });
    if (mode !== 'item' && mode !== 'note') return outcome('unknown', 'invalid-mode', false);
    const refusal = this.refuse(signal);
    if (refusal) return outcome(refusal.status, refusal.reason, false);
    const before = this.session.bankMode?.();
    if (!before) return outcome('unknown', 'bank-mode-unavailable', false);
    const open = this.tracker.interfaces();
    if (open.status !== 'known' || open.open.main !== 5292 || open.open.overlay !== null)
      return outcome('unknown', 'bank-unavailable', false);
    this.mainUnresolved = true;
    const result = await this.run(
      (cipher) => encodeButton(cipher, mode === 'note' ? 5386 : 5387),
      signal,
      () => {
        const current = this.session.bankMode?.();
        return current &&
          current.generation === before.generation &&
          current.sequence > before.sequence &&
          current.mode === mode
          ? 'bank-mode-observed'
          : null;
      },
      () => undefined,
    );
    if (result.status === 'completed') this.mainUnresolved = false;
    return outcome(result.status, result.reason, result.requestSent);
  }

  /** Presses one button only from the exact current, unambiguously visible main snapshot. */
  async pressMainButton(target: MainButtonTarget, signal: AbortSignal): Promise<MainButtonOutcome> {
    const outcome = (
      status: 'completed' | 'unknown',
      reason: string,
      requestSent: boolean,
    ): MainButtonOutcome => ({ status, reason, requestSent, view: this.tracker.mainInterface() });
    const refusal = this.refuse(signal);
    if (refusal) return outcome(refusal.status, refusal.reason, false);
    const view = this.tracker.mainInterface();
    const main = view.main;
    if (view.status !== 'known' || !main) return outcome('unknown', 'main-unavailable', false);
    if (!target || target.interfaceId !== main.id || target.revision !== main.revision)
      return outcome('unknown', 'main-changed', false);
    const button = main.components.find((component) => component.id === target.component);
    if (!button || button.buttonType !== 1 || button.visibility !== 'known' || !main.complete)
      return outcome('unknown', 'button-unavailable', false);
    const overlaps = main.components.some(
      (other) =>
        other.id !== button.id &&
        other.buttonType !== 0 &&
        button.x < other.x + other.width &&
        other.x < button.x + button.width &&
        button.y < other.y + other.height &&
        other.y < button.y + button.height,
    );
    if (overlaps) return outcome('unknown', 'button-ambiguous', false);
    const before = JSON.stringify(main.components);
    this.mainUnresolved = true;
    const result = await this.run(
      (cipher) => encodeButton(cipher, button.id),
      signal,
      () => {
        const current = this.tracker.mainInterface();
        if (current.status !== 'known') return null;
        if (!current.main) return 'main-closed';
        if (current.main.id !== main.id || JSON.stringify(current.main.components) !== before)
          return 'main-changed';
        return null;
      },
      () => undefined,
    );
    if (result.status === 'completed') this.mainUnresolved = false;
    return outcome(result.status, result.reason, result.requestSent);
  }

  /** Lists the item grids in the open main and side interfaces with only their clickable occupied slots. */
  containers(): ContainersView {
    const open = this.tracker.interfaces();
    const interfaceId = open.open.main ?? open.open.side;
    if (open.status !== 'known' || interfaceId === null)
      return {
        status: open.status,
        interfaceId: null,
        revision: this.tracker.revision,
        containers: [],
      };
    const grids = this.tracker.visibleGrids();
    const containers: ObservedContainer[] = [];
    for (const grid of grids.values()) {
      const view = this.session.container?.(grid.id);
      const options = this.tracker.gridOptions(grid.id);
      if (!view || view.status !== 'known' || !options) continue;
      const visible = new Set(grid.slots);
      containers.push({
        component: grid.id,
        total: grid.total,
        options,
        scroll: grid.scroller ? { offset: grid.scroller.offset, limit: grid.scroller.limit } : null,
        slots: view.slots
          .filter((entry) => visible.has(entry.slot))
          .map(({ slot, item, count }) => ({ slot, item, count })),
      });
    }
    return { status: open.status, interfaceId, revision: this.tracker.revision, containers };
  }

  /**
   * Moves the local scroll of the layer around an observed grid, as the graphical client's
   * scrollbar would; nothing is sent. Returns the clamped offset, or null if there is no such layer.
   */
  scrollContainer(component: number, offset: number): number | null {
    const grid = this.tracker.visibleGrids().get(component);
    if (!grid?.scroller) return null;
    return this.tracker.scrollLayer(grid.scroller.layer, offset);
  }

  /**
   * Requests one numbered option on an observed, currently clickable grid slot, then waits for that
   * slot's contents or the main interface to change. A change is evidence, not proof of the terms.
   */
  async interactContainer(
    target: ContainerTarget,
    signal: AbortSignal,
    guard?: Readonly<{ messageAfter: number }>,
  ): Promise<MainButtonOutcome> {
    return this.containerAction(target, signal, guard);
  }

  /** Withdraws a count through an observed Withdraw-X option and a fresh count prompt. */
  async withdrawX(
    target: ContainerTarget,
    count: number,
    signal: AbortSignal,
    guard?: Readonly<{ messageAfter: number }>,
  ): Promise<MainButtonOutcome> {
    return this.containerAction(target, signal, guard, count ?? NaN);
  }

  /** Validates and performs either one grid option or the two-phase withdrawal. */
  private async containerAction(
    target: ContainerTarget,
    signal: AbortSignal,
    guard?: Readonly<{ messageAfter: number }>,
    count?: number,
  ): Promise<MainButtonOutcome> {
    const outcome = (
      status: 'completed' | 'unknown',
      reason: string,
      requestSent: boolean,
    ): MainButtonOutcome => ({ status, reason, requestSent, view: this.tracker.mainInterface() });
    const refusal = this.refuse(signal);
    if (refusal) return outcome(refusal.status, refusal.reason, false);
    if (
      !target ||
      !Number.isSafeInteger(target.component) ||
      !Number.isSafeInteger(target.slot) ||
      !Number.isSafeInteger(target.item) ||
      !Number.isInteger(target.option)
    )
      return outcome('unknown', 'invalid-target', false);
    const view = this.containers();
    if (view.status !== 'known' || view.interfaceId === null)
      return outcome('unknown', 'containers-unavailable', false);
    const container = view.containers.find((entry) => entry.component === target.component);
    const slot = container?.slots.find(
      (entry) => entry.slot === target.slot && entry.item === target.item,
    );
    if (!container || !slot) return outcome('unknown', 'slot-unavailable', false);
    if (!container.options.some((entry) => entry.number === target.option))
      return outcome('unknown', 'option-unavailable', false);
    if (count !== undefined && (!Number.isSafeInteger(count) || count < 1 || count > 0x7fffffff))
      return outcome('unknown', 'invalid-count', false);
    if (
      count !== undefined &&
      !container.options.some(
        (entry) =>
          entry.number === target.option &&
          (entry.label === 'Withdraw X' || entry.label === 'Withdraw-X'),
      )
    )
      return outcome('unknown', 'option-unavailable', false);
    const promptBefore = count === undefined ? undefined : this.session.countPrompt?.();
    if (count !== undefined && (!promptBefore || !promptBefore.fresh))
      return outcome('unknown', 'prompt-unavailable', false);
    const before = this.tracker.mainInterface();
    if (
      guard !== undefined &&
      (!guard ||
        Object.keys(guard).join(',') !== 'messageAfter' ||
        guard.messageAfter === undefined)
    )
      return outcome('unknown', 'guard-invalid', false);
    const guardFailure = this.messageGuard(guard?.messageAfter);
    if (guardFailure) return outcome('unknown', guardFailure, false);
    this.mainUnresolved = true;
    const observe = () => {
      const current = this.tracker.mainInterface();
      if (current.status === 'known' && current.main?.id !== before.main?.id) return 'main-changed';
      const observed = this.session.container?.(target.component);
      if (observed?.status === 'known') {
        const now = observed.slots.find((entry) => entry.slot === target.slot);
        if (!now || now.item !== slot.item || now.count !== slot.count) return 'slot-changed';
      }
      return null;
    };
    if (count !== undefined && promptBefore !== undefined) {
      this.busy = true;
      this.humanInput = false;
      try {
        try {
          await this.session.send(
            (cipher) =>
              encodeInventoryButton(
                cipher,
                target.item,
                target.slot,
                target.component,
                target.option,
              ),
            signal,
          );
        } catch {
          return outcome('unknown', 'send-failed', true);
        }
        let countSent = false;
        for (;;) {
          if (this.humanInput) return outcome('unknown', 'human-input-observed', true);
          if (this.tracker.dialogue().status !== 'known')
            return outcome('unknown', 'session-lost', true);
          const failure = this.messageGuard(guard?.messageAfter);
          if (failure)
            return outcome(
              'unknown',
              failure === 'guard-death-observed' ? 'death-observed' : 'message-evidence-lost',
              true,
            );
          if (signal.aborted) return outcome('unknown', 'no-response-observed', true);
          const prompt = this.session.countPrompt?.();
          if (prompt === undefined || prompt.sequence > promptBefore.sequence + 1)
            return outcome('unknown', 'prompt-ambiguous', true);
          if (!countSent) {
            if (observe()) return outcome('unknown', 'context-changed', true);
            if (prompt.sequence === promptBefore.sequence + 1 && prompt.fresh && !prompt.open)
              return outcome('unknown', 'prompt-closed', true);
            if (prompt.sequence === promptBefore.sequence + 1 && prompt.fresh && prompt.open) {
              try {
                await this.session.send((cipher) => encodeCountDialog(cipher, count), signal);
              } catch {
                return outcome('unknown', 'send-failed', true);
              }
              countSent = true;
              continue;
            }
          } else {
            const reason = observe();
            if (reason) {
              this.mainUnresolved = false;
              return outcome('completed', reason, true);
            }
          }
          await new Promise((resolve) => setTimeout(resolve, pollMs));
        }
      } finally {
        this.busy = false;
      }
    }
    const result = await this.run(
      (cipher) =>
        encodeInventoryButton(cipher, target.item, target.slot, target.component, target.option),
      signal,
      () => {
        const current = this.tracker.mainInterface();
        if (current.status === 'known' && current.main?.id !== before.main?.id)
          return 'main-changed';
        const observed = this.session.container?.(target.component);
        if (observed?.status === 'known') {
          const now = observed.slots.find((entry) => entry.slot === target.slot);
          if (!now || now.item !== slot.item || now.count !== slot.count) return 'slot-changed';
        }
        return null;
      },
      () => undefined,
      guard?.messageAfter,
    );
    if (result.status === 'completed') this.mainUnresolved = false;
    return outcome(result.status, result.reason, result.requestSent);
  }

  /** Requests a validated backpack option and waits for the item or main interface to change. */
  async interactInventory(
    target: InventoryTarget,
    signal: AbortSignal,
  ): Promise<MainButtonOutcome> {
    const outcome = (
      status: 'completed' | 'unknown',
      reason: string,
      requestSent: boolean,
    ): MainButtonOutcome => ({ status, reason, requestSent, view: this.tracker.mainInterface() });
    const refusal = this.refuse(signal);
    if (refusal) return outcome(refusal.status, refusal.reason, false);
    const inventory = this.session.inventory?.();
    if (!target || inventory?.status !== 'known')
      return outcome('unknown', 'inventory-unavailable', false);
    const slot = inventory.slots.find(
      (entry) => entry.slot === target.slot && entry.item === target.item,
    );
    const options = this.session.inventoryOptions?.(target.item);
    if (
      !slot ||
      !Number.isInteger(target.option) ||
      target.option < 1 ||
      target.option > 5 ||
      !options?.includes(target.option)
    )
      return outcome('unknown', 'item-or-option-unavailable', false);
    const before = this.tracker.mainInterface();
    if (before.status !== 'known') return outcome('unknown', 'main-unavailable', false);
    this.mainUnresolved = true;
    const result = await this.run(
      (cipher) =>
        encodeHeldOption(cipher, target.item, target.slot, BACKPACK_COMPONENT, target.option),
      signal,
      () => {
        const current = this.tracker.mainInterface();
        if (
          current.status === 'known' &&
          current.main &&
          (!before.main ||
            current.main.id !== before.main.id ||
            JSON.stringify(current.main.components) !== JSON.stringify(before.main.components))
        )
          return 'main-changed';
        const observed = this.session.inventory?.();
        if (observed?.status === 'known') {
          const now = observed.slots.find((entry) => entry.slot === target.slot);
          if (!now || now.item !== slot.item || now.count !== slot.count)
            return 'inventory-changed';
        }
        return null;
      },
      () => undefined,
    );
    if (result.status === 'completed') this.mainUnresolved = false;
    return outcome(result.status, result.reason, result.requestSent);
  }

  /** Uses one observed backpack item on another and reports only an observed change. */
  async useInventoryOnInventory(
    source: HeldItemTarget,
    target: HeldItemTarget,
    signal: AbortSignal,
    guard?: Readonly<{ messageAfter: number }>,
  ): Promise<MainButtonOutcome> {
    const outcome = (
      status: 'completed' | 'unknown',
      reason: string,
      requestSent: boolean,
    ): MainButtonOutcome => ({ status, reason, requestSent, view: this.tracker.mainInterface() });
    const refusal = this.refuse(signal);
    if (refusal) return outcome(refusal.status, refusal.reason, false);
    const inventory = this.session.inventory?.();
    if (!source || !target || inventory?.status !== 'known')
      return outcome('unknown', 'inventory-unavailable', false);
    const first = inventory.slots.find(
      (slot) => slot.slot === source.slot && slot.item === source.item,
    );
    const second = inventory.slots.find(
      (slot) => slot.slot === target.slot && slot.item === target.item,
    );
    if (!first || !second || source.slot === target.slot)
      return outcome('unknown', 'item-unavailable', false);
    const before = this.tracker.mainInterface();
    const interfaces = this.tracker.interfaces();
    if (before.status !== 'known' || interfaces.status !== 'known')
      return outcome('unknown', 'interface-unavailable', false);
    if (
      guard !== undefined &&
      (!guard ||
        Object.keys(guard).join(',') !== 'messageAfter' ||
        guard.messageAfter === undefined)
    )
      return outcome('unknown', 'guard-invalid', false);
    const guardFailure = this.messageGuard(guard?.messageAfter);
    if (guardFailure) return outcome('unknown', guardFailure, false);
    this.mainUnresolved = true;
    const result = await this.run(
      (cipher) => encodeHeldUse(cipher, first, second, BACKPACK_COMPONENT),
      signal,
      () => {
        const current = this.tracker.mainInterface();
        const nowInterfaces = this.tracker.interfaces();
        if (
          current.status === 'known' &&
          JSON.stringify(current.main) !== JSON.stringify(before.main)
        )
          return 'main-changed';
        if (
          nowInterfaces.status === 'known' &&
          JSON.stringify(nowInterfaces.open) !== JSON.stringify(interfaces.open)
        )
          return 'interface-changed';
        const observed = this.session.inventory?.();
        if (observed?.status === 'known') {
          const matches = (item: typeof first) =>
            observed.slots.some(
              (slot) =>
                slot.slot === item.slot && slot.item === item.item && slot.count === item.count,
            );
          if (!matches(first) || !matches(second)) return 'inventory-changed';
        }
        return null;
      },
      () => undefined,
      guard?.messageAfter,
    );
    if (result.status === 'completed') this.mainUnresolved = false;
    return outcome(result.status, result.reason, result.requestSent);
  }

  /** Refuses a guarded action if newer death evidence or an incomplete message history exists. */
  private messageGuard(after: number | undefined): string | null {
    if (after === undefined) return null;
    if (!Number.isSafeInteger(after) || after < 0) return 'guard-invalid';
    const messages = this.session.messages?.(after);
    const latest = this.session.messages?.(0).messages.at(-1)?.seq ?? 0;
    if (!messages || messages.status !== 'known' || messages.missed || after > latest)
      return 'guard-evidence-unavailable';
    if (messages.messages.some((message) => message.text === 'Oh dear you are dead!'))
      return 'guard-death-observed';
    return null;
  }

  /** Why a new request cannot start, or null. */
  private refuse(signal: AbortSignal): DialogueOutcome | null {
    if (signal.aborted) return this.unsent('cancelled');
    if (this.busy) return this.unsent('action-in-progress');
    if (this.mainUnresolved) return this.unsent('action-unresolved');
    if (this.session.hasUnresolvedMovement()) return this.unsent('movement-unresolved');
    if (this.tracker.dialogue().status !== 'known') return this.unsent('dialogue-unavailable');
    return null;
  }

  /** Reports a page change: a different page opened, or the chat closed. */
  private changedFrom(page: number): string | null {
    const current = this.tracker.dialogue();
    if (current.status !== 'known') return null;
    if (current.page === null) return 'dialogue-closed';
    return current.page.page !== page ? 'dialogue-advanced' : null;
  }

  /** Sends one packet and polls until the observation function reports an outcome. */
  private async run(
    build: (cipher: OpcodeCipher) => Uint8Array,
    signal: AbortSignal,
    observe: () => string | null,
    afterSend: () => void,
    messageAfter?: number,
  ): Promise<DialogueOutcome> {
    this.busy = true;
    if (messageAfter !== undefined) this.mainUnresolved = true;
    this.humanInput = false;
    try {
      try {
        await this.session.send(build, signal);
      } catch {
        return this.result('unknown', 'send-failed', true);
      }
      afterSend();
      for (;;) {
        if (this.humanInput) return this.result('unknown', 'human-input-observed', true);
        if (this.tracker.dialogue().status === 'stale')
          return this.result('unknown', 'session-lost', true);
        const guardFailure = this.messageGuard(messageAfter);
        if (guardFailure)
          return this.result(
            'unknown',
            guardFailure === 'guard-death-observed' ? 'death-observed' : 'message-evidence-lost',
            true,
          );
        const reason = observe();
        if (reason) {
          if (messageAfter !== undefined) this.mainUnresolved = false;
          return this.result('completed', reason, true);
        }
        if (signal.aborted) return this.result('unknown', 'no-response-observed', true);
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
    } finally {
      this.busy = false;
    }
  }

  /** An outcome for a request refused before anything was sent. */
  private unsent(reason: string): DialogueOutcome {
    return this.result('unknown', reason, false);
  }

  /** Builds an outcome with the page currently open. */
  private result(
    status: 'completed' | 'unknown',
    reason: string,
    requestSent: boolean,
  ): DialogueOutcome {
    return { status, reason, requestSent, page: this.tracker.dialogue().page };
  }
}
