import { matchesBankSelectorDefinition } from '../interface/bank-selector-definition.ts';
import {
  findChoiceButtons,
  findContinueButtons,
  interfaceMembers,
  loadedInterfaceSnapshot,
} from '../interface/components.ts';
import { visibleGridSlots } from '../interface/grid-visibility.ts';
import type { VisibleGrid } from '../interface/grid-visibility.ts';
import type { InterfaceComponents, LoadedInterfaceComponents } from '../interface/components.ts';
import type { ServerPacket } from '../protocol/packet-stream.ts';
import type { Freshness } from './evidence.ts';

/** The interfaces the server has opened, by role. `null` means none is open in that role. */
export type OpenInterfaces = Readonly<{
  main: number | null;
  side: number | null;
  chat: number | null;
  overlay: number | null;
}>;
/** What the open interfaces are, with freshness. `unknown` means not observed yet. */
export type InterfacesView = Readonly<{ status: Freshness; open: OpenInterfaces }>;

/** Who speaks a dialogue page, as the interface shows it. `npcType` is the server's NPC type id. */
export type DialogueSpeaker =
  | Readonly<{ kind: 'npc'; npcType: number }>
  | Readonly<{ kind: 'player' }>
  | Readonly<{ kind: 'none' }>;
/** One selectable answer. `number` counts from 1 in the order shown. */
export type DialogueChoice = Readonly<{ number: number; text: string }>;
/** The chat page currently open. */
export type DialoguePage = Readonly<{
  /** Changes with every new page, so a script can tell a new page from the same one. */
  page: number;
  interfaceId: number;
  speaker: DialogueSpeaker;
  /** Text the server set on the page, in the order it arrived. Untrusted game text. */
  lines: readonly string[];
  /** Whether one continue button exists and has not been pressed on this page yet. */
  canContinue: boolean;
  /** The options, `null` when the page has none, or `'incomplete'` if some lack text. */
  choices: readonly DialogueChoice[] | 'incomplete' | null;
}>;
/** The dialogue state. `page: null` with status `known` means no chat page is open. */
export type DialogueView = Readonly<{ status: Freshness; page: DialoguePage | null }>;

/** One component in an open main interface; layout and text are client data, not puzzle answers. */
export type MainInterfaceComponent = Readonly<{
  id: number;
  type: number;
  buttonType: number;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string | null;
  object: number | null;
  visibility: 'known';
}>;
/** A copied view of the current main interface; null means none is open. */
export type MainInterfaceView = Readonly<{
  status: Freshness;
  main: Readonly<{
    id: number;
    revision: number;
    components: readonly MainInterfaceComponent[];
    /** False when some component visibility could not be established. */
    complete: boolean;
  }> | null;
}>;

type Head = Readonly<{ kind: 'npc'; npcType: number }> | Readonly<{ kind: 'player' }>;
type ComponentState = {
  text?: string;
  head?: Head;
  object?: number | null;
  hidden?: boolean;
  layoutChanged?: boolean;
  serverPosition?: Readonly<{ x: number; y: number }>;
  serverScrollRequest?: number;
  serverColor?: number;
};
type Chat = {
  id: number;
  page: number;
  members: Set<number>;
  states: Map<number, ComponentState>;
};
const BOUND = 200;
const BACKLOG = 500;
const contentPackets = new Set([
  'IF_OPENCHAT',
  'IF_OPENMAIN',
  'IF_OPENSIDE',
  'IF_OPENMAIN_SIDE',
  'IF_CLOSE',
  'IF_SETTEXT',
  'IF_SETCOLOUR',
  'IF_SETNPCHEAD',
  'IF_SETPLAYERHEAD',
  'IF_SETOBJECT',
  'IF_SETHIDE',
  'IF_SETPOSITION',
  'IF_SETSCROLLPOS',
  'IF_SETMODEL',
]);

/** Tracks the server's interface and chat packets, interpreting them with the client's definitions. */
export class InterfaceTracker {
  private components: InterfaceComponents | null = null;
  private interfaceArchiveSha256: string | null = null;
  private interfaceDataSha256: string | null = null;
  private main: number | null = null;
  private side: number | null = null;
  private overlay: number | null = null;
  private chatId: number | null = null;
  private chat: Chat | null = null;
  private mainContent: Chat | null = null;
  private sideContent: Chat | null = null;
  private mainHistory = new Map<number, ComponentState>();
  private mainHistoryLost = false;
  private readonly localScroll = new Map<number, number>();
  private recent = new Map<number, ComponentState>();
  private backlog: ServerPacket[] = [];
  private pageCount = 0;
  private resumed = false;
  private changes = 0;
  private broken = false;
  private stale = false;
  private inputIncomplete = false;
  private seen = false;

  /** Supplies the client's interface definitions and replays chat packets that arrived earlier. */
  setComponents(components: InterfaceComponents): void {
    this.components = structuredClone(components);
    this.interfaceArchiveSha256 = null;
    this.interfaceDataSha256 = null;
    const backlog = this.backlog;
    this.backlog = [];
    try {
      for (const packet of backlog) this.content(packet);
      this.changes++;
    } catch {
      this.fail();
    }
  }

  /** Installs a loader-issued archive snapshot; forged handles cannot assert provenance. */
  setLoadedComponents(loaded: LoadedInterfaceComponents): void {
    const snapshot = loadedInterfaceSnapshot(loaded);
    if (!snapshot) {
      this.interfaceArchiveSha256 = null;
      this.interfaceDataSha256 = null;
      this.changes++;
      return;
    }
    this.setComponents(snapshot.components);
    this.interfaceArchiveSha256 = snapshot.sha256;
    this.interfaceDataSha256 = snapshot.dataSha256;
  }

  /** Recognizes a witnessed bank definition, not visibility, hit routing, or action authority. */
  bankSelectorCompatibility(): Readonly<{ revision: number }> | null {
    return this.recognizeBankSelector(false);
  }

  /** Recognizes applied packet state without publishing an incomplete input stream. */
  private recognizeBankSelector(appliedPacket: boolean): Readonly<{ revision: number }> | null {
    const components = this.components;
    const content = this.mainContent;
    // Also pin decoded data because the host supplies the archive decompressor.
    if (
      this.stale ||
      this.broken ||
      (this.inputIncomplete && !appliedPacket) ||
      this.mainHistoryLost ||
      !this.seen ||
      this.main !== 5292 ||
      !content ||
      content.id !== 5292 ||
      !components ||
      this.interfaceArchiveSha256 !==
        '3968805e8984826a60a9b9b90bd3fbbaa923c44947ba6e1b93daf4ff0af23903' ||
      this.interfaceDataSha256 !==
        '19e934aedbf9bc515d273fe24e1641794208761e9128bf10757e3f8e8a0c2c82'
    )
      return null;
    if (!matchesBankSelectorDefinition(components)) return null;
    return { revision: this.changes };
  }

  /** Returns the current recognized bank opening generation, never a visibility claim. */
  bankSelectorGeneration(): number | null {
    return this.bankSelectorCompatibility() ? (this.mainContent?.page ?? null) : null;
  }

  /** Returns applied-packet generation only for ordered internal packet processing. */
  bankSelectorAppliedGeneration(): number | null {
    return this.recognizeBankSelector(true) ? (this.mainContent?.page ?? null) : null;
  }

  /** A counter that increases whenever the interface state changes. */
  get revision(): number {
    return this.changes;
  }

  /** Returns retained server layout requests, not current local scroll or rendered geometry. */
  serverLayoutUpdates(component: number): Readonly<{
    status: Freshness;
    position: Readonly<{ x: number; y: number }> | null;
    scrollRequest: number | null;
  }> {
    if (this.broken || !this.components?.has(component) || this.mainHistoryLost)
      return { status: this.stale ? 'stale' : 'unknown', position: null, scrollRequest: null };
    const state = this.mainHistory.get(component);
    return {
      status: this.stale ? 'stale' : 'known',
      position: state?.serverPosition ? { ...state.serverPosition } : null,
      scrollRequest: state?.serverScrollRequest ?? null,
    };
  }

  /** Withholds color inputs while ordered session frames remain unapplied. */
  setInputIncomplete(incomplete: boolean): void {
    if (!this.stale) this.inputIncomplete = incomplete;
  }

  /**
   * Returns internal color inputs for a member of the current main interface only.
   * These values do not account for client code, hover, conditional state or rendering.
   */
  openComponentColorInputs(componentId: number): Readonly<{
    status: Freshness;
    normal: number | null;
    active: number | null;
    source: 'definition' | 'server' | null;
    revision: number | null;
  }> {
    const unavailable = {
      status: this.stale ? ('stale' as const) : ('unknown' as const),
      normal: null,
      active: null,
      source: null,
      revision: null,
    };
    const content = this.mainContent;
    const component = this.components?.get(componentId);
    if (
      this.stale ||
      this.broken ||
      this.inputIncomplete ||
      this.mainHistoryLost ||
      !this.seen ||
      !content ||
      content.id !== this.main ||
      !content.members.has(componentId) ||
      !component
    )
      return unavailable;
    const serverColor = this.mainHistory.get(componentId)?.serverColor;
    return {
      status: 'known',
      normal: serverColor ?? component.colors.normal,
      active: component.colors.active,
      source: serverColor === undefined ? 'definition' : 'server',
      revision: this.changes,
    };
  }

  /** Marks the view as no longer current (disconnect or protocol failure). */
  invalidate(): void {
    this.stale = true;
    this.changes++;
  }

  /** Records that the continue button was pressed for this page, as the client does once per page. */
  markContinued(): void {
    this.resumed = true;
    this.changes++;
  }

  /** Applies one framed packet; a malformed interface packet makes the views unknown for good. */
  apply(packet: ServerPacket): void {
    if (this.broken || !packet.name.startsWith('IF_')) return;
    this.seen = true;
    try {
      this.roles(packet);
      if (!contentPackets.has(packet.name)) return;
      if (this.components) this.content(packet);
      else {
        this.backlog.push(packet);
        if (this.backlog.length > BACKLOG) {
          this.backlog.shift();
          this.mainHistoryLost = true;
        }
      }
    } catch {
      this.fail();
    }
  }

  /** Invalidates all views after malformed interface data or an incomplete replay. */
  private fail(): void {
    this.broken = true;
    this.chat = null;
    this.mainContent = null;
    this.sideContent = null;
    this.chatId = null;
    this.changes++;
  }

  /** Returns which interfaces are open, with freshness. */
  interfaces(): InterfacesView {
    if (this.broken || !this.seen)
      return { status: 'unknown', open: { main: null, side: null, chat: null, overlay: null } };
    return {
      status: this.stale ? 'stale' : 'known',
      open: { main: this.main, side: this.side, chat: this.chatId, overlay: this.overlay },
    };
  }

  /** Returns the open chat page, or null with status `known` when there is none. */
  dialogue(): DialogueView {
    if (this.broken || !this.seen || !this.components)
      return { status: this.stale ? 'stale' : 'unknown', page: null };
    const status = this.stale ? 'stale' : 'known';
    const chat = this.chat;
    if (!chat) return { status, page: null };
    if (chat.members.size === 0) return { status: 'unknown', page: null };
    const choiceIds = this.singleItemChoices() ?? findChoiceButtons(this.components, chat.members);
    const choiceSet = new Set(choiceIds);
    const lines: string[] = [];
    let speaker: DialogueSpeaker = { kind: 'none' };
    for (const [component, state] of chat.states) {
      if (state.head) speaker = state.head;
      if (state.text !== undefined && !choiceSet.has(component)) lines.push(state.text);
    }
    const texts = choiceIds.map((id) => chat.states.get(id)?.text);
    const choices: DialoguePage['choices'] =
      choiceIds.length === 0
        ? null
        : texts.every((text) => text)
          ? texts.map((text, index) => ({ number: index + 1, text: text as string }))
          : 'incomplete';
    const buttons = findContinueButtons(this.components, chat.members);
    return {
      status,
      page: {
        page: chat.page,
        interfaceId: chat.id,
        speaker,
        lines,
        canContinue: buttons.length === 1 && !this.resumed,
        choices,
      },
    };
  }

  /** Copies the open main interface's client components and server-set text and models. */
  mainInterface(): MainInterfaceView {
    if (this.broken || !this.seen || !this.components || this.mainHistoryLost)
      return { status: this.stale ? 'stale' : 'unknown', main: null };
    const status = this.stale ? 'stale' : 'known';
    if (this.main === null) return { status, main: null };
    const main = this.mainContent;
    if (!main || main.id !== this.main || !main.members.has(main.id))
      return { status: 'unknown', main: null };
    const result: MainInterfaceComponent[] = [];
    let complete = true;
    const visited = new Set<number>();
    const walk = (id: number, x: number, y: number, uncertain: boolean): void => {
      if (visited.has(id)) return;
      visited.add(id);
      const component = this.components?.get(id);
      if (!component) return;
      const state = main.states.get(id);
      if (state?.hidden ?? component.hidden) return;
      const unknown =
        uncertain ||
        component.conditional ||
        component.clientCode !== 0 ||
        Boolean(state?.layoutChanged);
      if (unknown) {
        complete = false;
        return;
      }
      result.push({
        id,
        type: component.type,
        buttonType: component.buttonType,
        x,
        y,
        width: component.width,
        height: component.height,
        text: state?.text ?? component.text,
        object: state?.object ?? null,
        visibility: 'known',
      });
      component.children.forEach((child, index) => {
        const position = component.childPositions[index];
        const descendant = this.components?.get(child);
        if (position && descendant) {
          const clipped =
            position.x < 0 ||
            position.y < 0 ||
            position.x + descendant.width > component.width ||
            position.y + descendant.height > component.height;
          walk(child, x + position.x, y + position.y, unknown || component.scrollable || clipped);
        }
      });
    };
    // The client draws the main modal after the overlay and routes menu actions to the modal.
    walk(main.id, 0, 0, false);
    return { status, main: { id: main.id, revision: this.changes, components: result, complete } };
  }

  /** Builds the tracked content of a newly opened interface, with states sent before it opened. */
  private openContent(id: number, components: InterfaceComponents): Chat {
    const members = interfaceMembers(components, id);
    const states = new Map<number, ComponentState>();
    for (const [component, state] of this.mainHistory) {
      if (!members.has(component)) continue;
      const pageState = { ...state };
      delete pageState.serverColor;
      if (Object.keys(pageState).length > 0) states.set(component, pageState);
    }
    this.pageCount++;
    return { id, page: this.pageCount, members, states };
  }

  /** The main and side interface contents the server currently has open, when trustworthy. */
  private openContents(): Chat[] {
    if (this.broken || this.stale || this.mainHistoryLost || !this.components) return [];
    const contents: Chat[] = [];
    if (this.mainContent && this.mainContent.id === this.main) contents.push(this.mainContent);
    if (this.sideContent && this.sideContent.id === this.side) contents.push(this.sideContent);
    return contents;
  }

  /**
   * Moves the ordinary player's local scroll of a layer in an open main or side interface, as the
   * graphical client's scrollbar or wheel would; nothing is sent. Returns the clamped offset, or
   * null when the layer is not a scrollable member of an observed interface.
   */
  scrollLayer(id: number, offset: number): number | null {
    const component = this.components?.get(id);
    if (
      !this.openContents().some((content) => content.members.has(id)) ||
      !component ||
      component.type !== 0 ||
      !component.scrollable ||
      !Number.isSafeInteger(offset)
    )
      return null;
    const limit = Math.max(0, (component.scrollHeight ?? 0) - component.height);
    const clamped = Math.min(Math.max(offset, 0), limit);
    // A local scroll is not a server interface change, so it does not advance the revision.
    this.localScroll.set(id, clamped);
    return clamped;
  }

  /**
   * The item-grid slots a player could currently click in the open main and side interfaces, given
   * local scrolling. Each interface is judged within its own panel. Unknown state hides slots;
   * this is not evidence of what each slot contains.
   */
  visibleGrids(): ReadonlyMap<number, VisibleGrid> {
    const components = this.components;
    const result = new Map<number, VisibleGrid>();
    if (!components) return result;
    for (const content of this.openContents()) {
      const grids = visibleGridSlots(components, content.id, {
        hidden: (id) => content.states.get(id)?.hidden ?? components.get(id)?.hidden ?? false,
        layoutKnown: (id) => content.states.get(id)?.serverPosition === undefined,
        scroll: (id) => {
          const local = this.localScroll.get(id);
          if (local !== undefined) return local;
          return content.states.get(id)?.serverScrollRequest ?? 0;
        },
      });
      for (const [id, grid] of grids) result.set(id, grid);
    }
    return result;
  }

  /** The client's numbered options for an item grid in an open main or side interface, or null. */
  gridOptions(id: number): readonly Readonly<{ number: number; label: string }>[] | null {
    const component = this.components?.get(id);
    if (!this.openContents().some((content) => content.members.has(id)) || component?.type !== 2)
      return null;
    return component.inventory?.options ?? null;
  }

  /** The component to press to continue the open page, or null if not exactly one. */
  continueComponent(): number | null {
    if (this.broken || !this.components || !this.chat || this.resumed) return null;
    const buttons = findContinueButtons(this.components, this.chat.members);
    return buttons.length === 1 ? (buttons[0] as number) : null;
  }

  /** The component of option `number` (from 1) if every option has text, else null. */
  choiceComponent(number: number): number | null {
    const chat = this.chat;
    if (this.broken || !this.components || !chat || !Number.isInteger(number)) return null;
    const ids = this.singleItemChoices() ?? findChoiceButtons(this.components, chat.members);
    if (ids.length === 0 || !ids.every((id) => chat.states.get(id)?.text)) return null;
    return ids[number - 1] ?? null;
  }

  /** Recognises overlapping ordinary-client Make 1 menus only when every group is unambiguous. */
  private singleItemChoices(): number[] | null {
    const chat = this.chat;
    const components = this.components;
    if (!chat || !components) return null;
    const root = components.get(chat.id);
    if (!root || root.hidden || root.scrollable || root.conditional || root.clientCode !== 0)
      return null;
    const choices = findChoiceButtons(components, chat.members);
    const groups = new Map<string, number[]>();
    for (const id of choices) {
      const index = root.children.indexOf(id);
      const component = components.get(id);
      const position = root.childPositions[index];
      const state = chat.states.get(id);
      if (
        index < 0 ||
        !component ||
        !position ||
        component.hidden ||
        component.conditional ||
        component.clientCode !== 0 ||
        state?.layoutChanged ||
        state?.hidden
      )
        return null;
      const key = `${position.x},${position.y},${component.width},${component.height}`;
      const group = groups.get(key) ?? [];
      group.push(id);
      groups.set(key, group);
    }
    if (groups.size === 0) return null;
    const result: number[] = [];
    for (const group of groups.values()) {
      if (group.length < 2) return null;
      const labelled = group.filter((id) => Boolean(chat.states.get(id)?.text));
      if (labelled.length !== 1) return null;
      const id = labelled[0] as number;
      if (components.get(id)?.buttonText !== 'Make 1') return null;
      result.push(id);
    }
    return result.sort((a, b) => a - b);
  }

  /** Tracks which interface fills each role; this needs no definitions. */
  private roles(packet: ServerPacket): void {
    const { name, payload } = packet;
    const short = (at: number): number => ((payload[at] ?? 0) << 8) | (payload[at + 1] ?? 0);
    if (name === 'IF_OPENCHAT') {
      if (payload.length !== 2) throw new Error('INVALID_CHAT_PACKET');
      this.chatId = short(0);
      this.main = null;
      this.side = null;
    } else if (name === 'IF_OPENMAIN_SIDE') {
      if (payload.length !== 4) throw new Error('INVALID_INTERFACE_PACKET');
      this.chatId = null;
      this.main = short(0);
      this.side = short(2);
    } else if (name === 'IF_OPENMAIN') {
      if (payload.length !== 2) throw new Error('INVALID_INTERFACE_PACKET');
      this.chatId = null;
      this.side = null;
      this.main = short(0);
    } else if (name === 'IF_OPENSIDE') {
      if (payload.length !== 2) throw new Error('INVALID_INTERFACE_PACKET');
      this.chatId = null;
      this.main = null;
      this.side = short(0);
    } else if (name === 'IF_OPENOVERLAY') {
      if (payload.length !== 2) throw new Error('INVALID_INTERFACE_PACKET');
      this.overlay = short(0) === 0xffff ? null : short(0);
    } else if (name === 'IF_CLOSE') {
      if (payload.length !== 0) throw new Error('INVALID_CLOSE_PACKET');
      this.chatId = null;
      this.main = null;
      this.side = null;
    } else return;
    this.seen = true;
    this.changes++;
  }

  /** Applies the chat packets exactly as the prototype and the client do, using definitions. */
  private content(packet: ServerPacket): void {
    const components = this.components as InterfaceComponents;
    const { name, payload } = packet;
    const short = (at: number): number => ((payload[at] ?? 0) << 8) | (payload[at + 1] ?? 0);
    const signed = (at: number): number => {
      const value = short(at);
      return value > 32767 ? value - 65536 : value;
    };
    if (name === 'IF_OPENCHAT') {
      this.mainContent = null;
      this.sideContent = null;
      const id = short(0);
      const members = interfaceMembers(components, id);
      const states = new Map<number, ComponentState>();
      // Text and heads sent before the open belong to this page when they sit inside it.
      for (const [component, state] of this.recent)
        if (members.has(component)) {
          states.set(component, state);
          this.recent.delete(component);
        }
      this.pageCount++;
      this.chat = { id, page: this.pageCount, members, states };
      this.resumed = false;
    } else if (name === 'IF_CLOSE') {
      // The server writes text immediately but defers the open to the end of the tick, emitting a
      // close first when another modal is open. The client keeps component text across a close, so
      // text sent before this close still belongs to the page that opens next.
      this.chat = null;
      this.mainContent = null;
      this.sideContent = null;
    } else if (name === 'IF_OPENMAIN' || name === 'IF_OPENMAIN_SIDE') {
      this.chat = null;
      this.resumed = false;
      this.mainContent = this.openContent(short(0), components);
      this.sideContent =
        name === 'IF_OPENMAIN_SIDE' ? this.openContent(short(2), components) : null;
    } else if (name === 'IF_OPENSIDE') {
      this.chat = null;
      this.mainContent = null;
      this.sideContent = this.openContent(short(0), components);
      this.resumed = false;
    } else if (
      name === 'IF_SETTEXT' ||
      name === 'IF_SETCOLOUR' ||
      name === 'IF_SETNPCHEAD' ||
      name === 'IF_SETPLAYERHEAD' ||
      name === 'IF_SETOBJECT' ||
      name === 'IF_SETHIDE' ||
      name === 'IF_SETPOSITION' ||
      name === 'IF_SETSCROLLPOS' ||
      name === 'IF_SETMODEL'
    ) {
      if (name === 'IF_SETTEXT' && payload.length < 3) throw new Error('INVALID_TEXT_PACKET');
      if (name === 'IF_SETCOLOUR' && payload.length !== 4) throw new Error('INVALID_COLOR_PACKET');
      if (name === 'IF_SETNPCHEAD' && payload.length !== 4) throw new Error('INVALID_HEAD_PACKET');
      if (name === 'IF_SETPLAYERHEAD' && payload.length !== 2)
        throw new Error('INVALID_HEAD_PACKET');
      if (name === 'IF_SETOBJECT' && payload.length !== 6) throw new Error('INVALID_OBJECT_PACKET');
      if (name === 'IF_SETHIDE' && payload.length !== 3) throw new Error('INVALID_HIDE_PACKET');
      if (name === 'IF_SETPOSITION' && payload.length !== 6)
        throw new Error('INVALID_POSITION_PACKET');
      if ((name === 'IF_SETSCROLLPOS' || name === 'IF_SETMODEL') && payload.length !== 4)
        throw new Error('INVALID_COMPONENT_PACKET');
      const component = short(0);
      let change: ComponentState;
      if (name === 'IF_SETTEXT') {
        const end = payload.indexOf(10, 2);
        change = {
          text: String.fromCharCode(...payload.subarray(2, end === -1 ? payload.length : end)),
        };
      } else if (name === 'IF_SETCOLOUR') {
        if (!components.has(component)) throw new Error('INVALID_COLOR_COMPONENT');
        const color = short(2);
        change = {
          serverColor:
            (((color >> 10) & 31) << 19) + (((color >> 5) & 31) << 11) + ((color & 31) << 3),
        };
      } else if (name === 'IF_SETNPCHEAD')
        change = { head: { kind: 'npc', npcType: short(2) }, object: null };
      else if (name === 'IF_SETPLAYERHEAD') change = { head: { kind: 'player' }, object: null };
      else if (name === 'IF_SETOBJECT') change = { object: short(2) === 65535 ? null : short(2) };
      else if (name === 'IF_SETHIDE') change = { hidden: payload[2] === 1 };
      else if (name === 'IF_SETMODEL') change = { object: null };
      else if (name === 'IF_SETPOSITION')
        change = { layoutChanged: true, serverPosition: { x: signed(2), y: signed(4) } };
      else change = { layoutChanged: true, serverScrollRequest: short(2) };
      if (name === 'IF_SETSCROLLPOS') this.localScroll.delete(component);
      if (!this.mainHistoryLost) {
        this.mainHistory.set(component, { ...(this.mainHistory.get(component) ?? {}), ...change });
        if (this.mainHistory.size > 1000) {
          this.mainHistory.clear();
          this.mainHistoryLost = true;
        }
      }
      // Color inputs are read from bounded mainHistory. Adding color-only entries to the
      // smaller page cache could evict layout or text guards for an open interface.
      if (name !== 'IF_SETCOLOUR') {
        const target = this.chat?.members.has(component)
          ? this.chat.states
          : this.mainContent?.members.has(component)
            ? this.mainContent.states
            : this.sideContent?.members.has(component)
              ? this.sideContent.states
              : this.recent;
        target.set(component, { ...(target.get(component) ?? {}), ...change });
        if (target.size > BOUND) target.delete(target.keys().next().value as number);
      }
    }
    this.changes++;
  }
}
