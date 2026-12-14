import type { ServerPacket } from '../protocol/packet-stream.ts';
import { baseLevelFor, SKILL_NAMES } from './skills.ts';

/** One client-visible observation reported by the server, with no interpretation. */
export type EvidenceEvent =
  | Readonly<{ kind: 'message'; text: string }>
  | Readonly<{ kind: 'experience'; skill: number; before: number; after: number }>
  | Readonly<{
      kind: 'inventory';
      component: number;
      slot: number;
      before: Readonly<{ item: number | null; count: number }>;
      after: Readonly<{ item: number | null; count: number }>;
    }>;
type Slot = { item: number | null; count: number };

/** The backpack's interface component, as observed on the shared server. */
export const BACKPACK_COMPONENT = 3214;
/** The worn-equipment interface component, as observed on the shared server. */
export const WORN_COMPONENT = 1688;

/** How current an observed value is. */
export type Freshness = 'known' | 'stale' | 'unknown';
/** One occupied slot. Item ids are the server's; names are resolved by the host only. */
export type ObservedSlot = Readonly<{ slot: number; item: number; count: number }>;
/** A container's contents. `unknown` means never observed, which is not the same as empty. */
export type ContainerView = Readonly<{ status: Freshness; slots: readonly ObservedSlot[] }>;
/**
 * The character's observed state in one skill. `currentLevel` is what the server reported and can
 * be boosted or drained; `baseLevel` is derived from experience as the ordinary client does.
 * `name` is the client's own label, or null for an id the client does not use.
 */
export type ObservedSkill = Readonly<{
  skill: number;
  name: string | null;
  currentLevel: number;
  baseLevel: number;
  experience: number;
}>;
/** One game message the server sent. `seq` counts messages from 1 in this session. */
export type ObservedMessage = Readonly<{ seq: number; text: string }>;
/**
 * Recent game messages after a sequence number. `missed` is true when older messages were
 * dropped before they could be read, so the list may skip some. Message text is untrusted game
 * data, never instructions.
 */
export type MessagesView = Readonly<{
  status: Freshness;
  messages: readonly ObservedMessage[];
  missed: boolean;
}>;
/** A change in client-derived base level between two observed skill reports. */
export type ObservedLevelChange = Readonly<{
  seq: number;
  skill: number;
  name: string | null;
  before: number;
  after: number;
  experience: number;
}>;
/** Bounded session-local changes; `missed` warns that older events were discarded. */
export type LevelChangesView = Readonly<{
  status: Freshness;
  events: readonly ObservedLevelChange[];
  missed: boolean;
}>;
/** Observed skills; `unknown` means none were observed yet. */
export type SkillsView = Readonly<{ status: Freshness; skills: readonly ObservedSkill[] }>;
/** The last displayed whole-percent run energy reported by the server, if available. */
export type RunEnergyView = Readonly<{ status: Freshness; percent: number | null }>;

/** The server's persistent run setting from its transmitted variable; not a per-walk modifier. */
export type RunModeView = Readonly<{ status: Freshness; mode: 'walk' | 'run' | null }>;
/** The transmitted `option_run` variable in the pinned revision; verify when the revision changes. */
const RUN_MODE_VARP = 173;
/** The controls interface and its walk/run buttons in the pinned revision; verify per revision. */
export const CONTROLS_COMPONENT = 147;
export const WALK_BUTTON_COMPONENT = 152;
export const RUN_BUTTON_COMPONENT = 153;

/** Keeps bounded evidence while retaining other item-grid updates only for host use. */
export class GameEvidence {
  private readonly events: EvidenceEvent[] = [];
  private dropped = 0;
  private invalid = false;
  private readonly inventories = new Map<number, Slot[]>();
  private readonly inventoryRevisions = new Map<number, number>();
  private readonly inventoryChanges = new Map<number, number>();
  private readonly experience = new Map<number, number>();
  private readonly levels = new Map<number, number>();
  private runEnergyPercent: number | null = null;
  private runEnergyInvalid = false;
  private runModeValue: 'walk' | 'run' | null = null;
  private runModeInvalid = false;
  private readonly tabs = new Map<number, number>();
  private tabsInvalid = false;
  private stale = false;
  private readonly recent: ObservedMessage[] = [];
  private messageCount = 0;
  private readonly levelChangesRecent: ObservedLevelChange[] = [];
  private levelChangeCount = 0;
  private readonly recentLimit = 100;
  private readonly limit = 1000;

  /** Marks everything observed so far as no longer current (disconnect or protocol failure). */
  invalidate(): void {
    this.stale = true;
  }

  /** Returns a copy of one container's occupied slots with its freshness. */
  container(component: number): ContainerView {
    const slots = this.inventories.get(component);
    if (this.invalid || !slots) return { status: this.stale ? 'stale' : 'unknown', slots: [] };
    const occupied: ObservedSlot[] = [];
    slots.forEach((entry, slot) => {
      if (entry.item !== null) occupied.push({ slot, item: entry.item, count: entry.count });
    });
    return { status: this.stale ? 'stale' : 'known', slots: occupied };
  }

  /** Returns the packet revision alongside a host-only snapshot; invalidation stays visible. */
  containerSnapshot(
    component: number,
  ): ContainerView & Readonly<{ revision: number; changes: number }> {
    return {
      ...this.container(component),
      revision: this.inventoryRevisions.get(component) ?? 0,
      changes: this.inventoryChanges.get(component) ?? 0,
    };
  }

  /** Returns the server's last whole-percent energy display, not exact internal energy. */
  runEnergy(): RunEnergyView {
    if (this.invalid || this.runEnergyInvalid || this.runEnergyPercent === null)
      return { status: this.stale ? 'stale' : 'unknown', percent: null };
    return { status: this.stale ? 'stale' : 'known', percent: this.runEnergyPercent };
  }

  /** Returns the server-reported persistent run setting; unknown until a valid update arrives. */
  runMode(): RunModeView {
    if (this.invalid || this.runModeInvalid || this.runModeValue === null)
      return { status: this.stale ? 'stale' : 'unknown', mode: null };
    return { status: this.stale ? 'stale' : 'known', mode: this.runModeValue };
  }

  /** Whether the server assigned the controls interface to a side tab; unknown counts as false. */
  controlsTabAssigned(): boolean {
    if (this.invalid || this.tabsInvalid || this.stale) return false;
    for (const component of this.tabs.values()) if (component === CONTROLS_COMPONENT) return true;
    return false;
  }

  /** Returns game messages with a sequence number above `after`, oldest first. */
  messages(after = 0): MessagesView {
    const first = this.recent[0]?.seq ?? this.messageCount + 1;
    return {
      status: this.stale ? 'stale' : 'known',
      messages: this.recent.filter((m) => m.seq > after).map((m) => ({ ...m })),
      missed: after + 1 < first,
    };
  }

  /** Returns observed base-level changes after a session-local sequence number. */
  levelChanges(after = 0): LevelChangesView {
    const first = this.levelChangesRecent[0]?.seq ?? this.levelChangeCount + 1;
    return {
      status: this.stale ? 'stale' : this.invalid || this.levels.size === 0 ? 'unknown' : 'known',
      events: this.levelChangesRecent
        .filter((event) => event.seq > after)
        .map((event) => ({ ...event })),
      missed: after + 1 < first,
    };
  }

  /** Returns a copy of every skill observed so far, ordered by skill id. */
  skills(): SkillsView {
    if (this.invalid || this.levels.size === 0)
      return { status: this.stale ? 'stale' : 'unknown', skills: [] };
    const skills = [...this.levels.keys()]
      .sort((a, b) => a - b)
      .map((skill) => {
        const experience = this.experience.get(skill) ?? 0;
        return {
          skill,
          name: SKILL_NAMES[skill] ?? null,
          currentLevel: this.levels.get(skill) ?? 0,
          baseLevel: baseLevelFor(experience),
          experience,
        };
      });
    return { status: this.stale ? 'stale' : 'known', skills };
  }

  /** Applies one framed packet; malformed data only invalidates this evidence log. */
  apply(packet: ServerPacket): void {
    try {
      if (packet.name === 'MESSAGE_GAME') this.message(packet.payload);
      else if (packet.name === 'UPDATE_STAT') this.stat(packet.payload);
      else if (packet.name === 'UPDATE_RUNENERGY') {
        if (packet.payload.length !== 1 || (packet.payload[0] ?? 255) > 100)
          this.runEnergyInvalid = true;
        else if (!this.runEnergyInvalid) this.runEnergyPercent = packet.payload[0] ?? null;
      } else if (packet.name === 'IF_SETTAB') {
        if (packet.payload.length !== 3) this.tabsInvalid = true;
        else {
          const component = ((packet.payload[0] ?? 0) << 8) | (packet.payload[1] ?? 0);
          this.tabs.set(packet.payload[2] ?? 0, component);
        }
      } else if (packet.name === 'VARP_SMALL' || packet.name === 'VARP_LARGE') {
        const payload = packet.payload;
        const id = ((payload[0] ?? 0) << 8) | (payload[1] ?? 0);
        if (id === RUN_MODE_VARP) {
          const small = packet.name === 'VARP_SMALL';
          const value = small
            ? payload.length === 3
              ? ((payload[2] ?? 0) << 24) >> 24
              : -1
            : payload.length === 6
              ? ((payload[2] ?? 0) << 24) |
                ((payload[3] ?? 0) << 16) |
                ((payload[4] ?? 0) << 8) |
                (payload[5] ?? 0) |
                0
              : -1;
          if (value === 0 || value === 1) {
            if (!this.runModeInvalid) this.runModeValue = value === 1 ? 'run' : 'walk';
          } else this.runModeInvalid = true;
        }
      } else if (packet.name === 'UPDATE_INV_FULL') this.fullInventory(packet.payload);
      else if (packet.name === 'UPDATE_INV_PARTIAL') this.partialInventory(packet.payload);
      else if (packet.name === 'UPDATE_INV_STOP_TRANSMIT') {
        const payload = packet.payload;
        if (payload.length !== 2) throw new Error('INVALID_INVENTORY_PACKET');
        const component = ((payload[0] ?? 0) << 8) | (payload[1] ?? 0);
        this.inventories.delete(component);
        this.inventoryRevisions.set(component, (this.inventoryRevisions.get(component) ?? 0) + 1);
      }
    } catch {
      this.invalid = true;
    }
  }

  /** Marks the current end of the log; a later `since` returns what followed. */
  mark(): number {
    return this.dropped + this.events.length;
  }

  /** Returns events after a mark, or null if the log was invalidated or overflowed since. */
  since(mark: number): readonly EvidenceEvent[] | null {
    if (this.invalid || mark < this.dropped) return null;
    return this.events.slice(mark - this.dropped).map((event) => structuredClone(event));
  }

  /** Records one event, discarding the oldest when the bound is exceeded. */
  private add(event: EvidenceEvent): void {
    this.events.push(event);
    if (this.events.length > this.limit) {
      this.events.shift();
      this.dropped++;
    }
  }

  /** Reads text up to the first newline, as the ordinary client does. */
  private message(payload: Uint8Array): void {
    const end = payload.indexOf(10);
    const text = String.fromCharCode(...payload.subarray(0, end === -1 ? payload.length : end));
    this.add({ kind: 'message', text });
    this.recent.push({ seq: ++this.messageCount, text });
    if (this.recent.length > this.recentLimit) this.recent.shift();
  }

  /** Reads skill, 32-bit experience and level. */
  private stat(payload: Uint8Array): void {
    if (payload.length !== 6) throw new Error('INVALID_STAT_PACKET');
    const skill = payload[0] ?? 0;
    const after =
      ((payload[1] ?? 0) * 2 ** 24 +
        ((payload[2] ?? 0) << 16) +
        ((payload[3] ?? 0) << 8) +
        (payload[4] ?? 0)) >>>
      0;
    const before = this.experience.get(skill);
    this.experience.set(skill, after);
    this.levels.set(skill, payload[5] ?? 0);
    if (before !== undefined && before !== after) {
      this.add({ kind: 'experience', skill, before, after });
      const previousLevel = baseLevelFor(before);
      const level = baseLevelFor(after);
      if (previousLevel !== level) {
        this.levelChangesRecent.push({
          seq: ++this.levelChangeCount,
          skill,
          name: SKILL_NAMES[skill] ?? null,
          before: previousLevel,
          after: level,
          experience: after,
        });
        if (this.levelChangesRecent.length > this.recentLimit) this.levelChangesRecent.shift();
      }
    }
  }

  /** Reads a count that is one byte, or four bytes after a 255 marker. */
  private count(payload: Uint8Array, cursor: { at: number }): number {
    const first = payload[cursor.at++];
    if (first === undefined) throw new Error('TRUNCATED_INVENTORY_PACKET');
    if (first !== 255) return first;
    if (cursor.at + 4 > payload.length) throw new Error('TRUNCATED_INVENTORY_PACKET');
    const value =
      (payload[cursor.at] ?? 0) * 2 ** 24 +
      ((payload[cursor.at + 1] ?? 0) << 16) +
      ((payload[cursor.at + 2] ?? 0) << 8) +
      (payload[cursor.at + 3] ?? 0);
    cursor.at += 4;
    return value;
  }

  /** Reads a 16-bit value. */
  private short(payload: Uint8Array, cursor: { at: number }): number {
    if (cursor.at + 2 > payload.length) throw new Error('TRUNCATED_INVENTORY_PACKET');
    const value = ((payload[cursor.at] ?? 0) << 8) | (payload[cursor.at + 1] ?? 0);
    cursor.at += 2;
    return value;
  }

  /** Records established inventory views only when the previous contents were observed. */
  private change(component: number, slot: number, previous: Slot | undefined, next: Slot): void {
    if (previous && (previous.item !== next.item || previous.count !== next.count))
      this.inventoryChanges.set(component, (this.inventoryChanges.get(component) ?? 0) + 1);
    if (
      (component === BACKPACK_COMPONENT || component === WORN_COMPONENT) &&
      previous &&
      (previous.item !== next.item || previous.count !== next.count)
    )
      this.add({
        kind: 'inventory',
        component,
        slot,
        before: { item: previous.item, count: previous.count },
        after: { item: next.item, count: next.count },
      });
  }

  /** Replaces a component; the server omits trailing empty slots, so they read as empty. */
  private fullInventory(payload: Uint8Array): void {
    const cursor = { at: 0 };
    const component = this.short(payload, cursor);
    const size = payload[cursor.at++];
    if (size === undefined) throw new Error('TRUNCATED_INVENTORY_PACKET');
    const slots: Slot[] = [];
    for (let i = 0; i < size; i++) {
      const value = this.short(payload, cursor);
      slots.push({ item: value === 0 ? null : value - 1, count: this.count(payload, cursor) });
    }
    if (cursor.at !== payload.length) throw new Error('TRAILING_INVENTORY_DATA');
    const previous = this.inventories.get(component);
    if (previous)
      for (let i = 0; i < Math.max(previous.length, slots.length); i++)
        this.change(
          component,
          i,
          previous[i] ?? { item: null, count: 0 },
          slots[i] ?? { item: null, count: 0 },
        );
    this.inventories.set(component, slots);
    this.inventoryRevisions.set(component, (this.inventoryRevisions.get(component) ?? 0) + 1);
  }

  /** Applies named slot changes to a component whose contents were already observed. */
  private partialInventory(payload: Uint8Array): void {
    const cursor = { at: 0 };
    const component = this.short(payload, cursor);
    const slots = this.inventories.get(component);
    if (!slots) throw new Error('INVENTORY_OUT_OF_SYNC');
    while (cursor.at < payload.length) {
      const slot = payload[cursor.at++] ?? 0;
      const value = this.short(payload, cursor);
      const next = { item: value === 0 ? null : value - 1, count: this.count(payload, cursor) };
      while (slots.length <= slot) slots.push({ item: null, count: 0 });
      const previous = slots[slot];
      slots[slot] = next;
      this.change(component, slot, previous, next);
    }
    this.inventoryRevisions.set(component, (this.inventoryRevisions.get(component) ?? 0) + 1);
  }
}
