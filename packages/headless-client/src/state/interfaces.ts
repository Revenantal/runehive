import {
  findChoiceButtons,
  findContinueButtons,
  interfaceMembers,
} from '../interface/components.ts';
import type { InterfaceComponents } from '../interface/components.ts';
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

type Head = Readonly<{ kind: 'npc'; npcType: number }> | Readonly<{ kind: 'player' }>;
type ComponentState = { text?: string; head?: Head };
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
  'IF_SETNPCHEAD',
  'IF_SETPLAYERHEAD',
]);

/** Tracks the server's interface and chat packets, interpreting them with the client's definitions. */
export class InterfaceTracker {
  private components: InterfaceComponents | null = null;
  private main: number | null = null;
  private side: number | null = null;
  private overlay: number | null = null;
  private chatId: number | null = null;
  private chat: Chat | null = null;
  private recent = new Map<number, ComponentState>();
  private backlog: ServerPacket[] = [];
  private pageCount = 0;
  private resumed = false;
  private changes = 0;
  private broken = false;
  private stale = false;
  private seen = false;

  /** Supplies the client's interface definitions and replays chat packets that arrived earlier. */
  setComponents(components: InterfaceComponents): void {
    this.components = components;
    const backlog = this.backlog;
    this.backlog = [];
    for (const packet of backlog) this.content(packet);
    this.changes++;
  }

  /** A counter that increases whenever the interface state changes. */
  get revision(): number {
    return this.changes;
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
        if (this.backlog.length > BACKLOG) this.backlog.shift();
      }
    } catch {
      this.broken = true;
      this.chat = null;
      this.chatId = null;
      this.changes++;
    }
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
    const choiceIds = findChoiceButtons(this.components, chat.members);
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
    const ids = findChoiceButtons(this.components, chat.members);
    if (ids.length === 0 || !ids.every((id) => chat.states.get(id)?.text)) return null;
    return ids[number - 1] ?? null;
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
    if (name === 'IF_OPENCHAT') {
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
      this.chat = null;
      this.recent.clear();
    } else if (name === 'IF_OPENMAIN' || name === 'IF_OPENSIDE' || name === 'IF_OPENMAIN_SIDE') {
      this.chat = null;
      this.resumed = false;
    } else if (name === 'IF_SETTEXT' || name === 'IF_SETNPCHEAD' || name === 'IF_SETPLAYERHEAD') {
      if (name === 'IF_SETTEXT' && payload.length < 3) throw new Error('INVALID_TEXT_PACKET');
      if (name === 'IF_SETNPCHEAD' && payload.length !== 4) throw new Error('INVALID_HEAD_PACKET');
      if (name === 'IF_SETPLAYERHEAD' && payload.length !== 2)
        throw new Error('INVALID_HEAD_PACKET');
      const component = short(0);
      let change: ComponentState;
      if (name === 'IF_SETTEXT') {
        const end = payload.indexOf(10, 2);
        change = {
          text: String.fromCharCode(...payload.subarray(2, end === -1 ? payload.length : end)),
        };
      } else if (name === 'IF_SETNPCHEAD') change = { head: { kind: 'npc', npcType: short(2) } };
      else change = { head: { kind: 'player' } };
      const target = this.chat?.members.has(component) ? this.chat.states : this.recent;
      target.set(component, { ...(target.get(component) ?? {}), ...change });
      if (target.size > BOUND) target.delete(target.keys().next().value as number);
    }
    this.changes++;
  }
}
