import { actionMethods } from './action-gate.mjs';
import { describeTrigger, loadPassive, triggerKey } from './passive-catalogue.mjs';

const tickMs = 250;
const maxQueued = 4;

/** Whether `text` says `name` as a word, ignoring case. */
function mentions(text, name) {
  if (typeof text !== 'string' || name.length < 2) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(text);
}

/**
 * Runs equipped passive scripts: the host reads each one's declared trigger against what the
 * character perceives, and only a fired trigger starts its handler. At most `slots` can be
 * equipped, one handler runs at a time, and each trigger has a cooldown overall and per speaker.
 */
export function createPassiveRunner({
  player,
  gate,
  catalogue,
  selfName,
  notify,
  signal,
  slots = 8,
  load = loadPassive,
  now = Date.now,
  interval = tickMs,
}) {
  const defs = new Map(catalogue.map((def) => [def.name, def]));
  const equipped = new Map();
  let cursor = null;
  let timer = null;
  let running = null;
  let lastView = '';
  let backpack = null;

  /** Returns the catalogue with each script's equipped state and counters. */
  function view() {
    return {
      slots,
      items: catalogue.map((def) => {
        const entry = equipped.get(def.name);
        return {
          name: def.name,
          label: def.label,
          description: def.description,
          priority: def.priority,
          when: describeTrigger(def.trigger),
          equipped: Boolean(entry),
          state: !entry
            ? 'unequipped'
            : running === entry
              ? 'running'
              : entry.queue.length
                ? 'queued'
                : 'idle',
          fires: entry?.fires ?? 0,
          suppressed: entry?.suppressed ?? 0,
          lastFiredAt: entry?.lastFiredAt ?? null,
        };
      }),
    };
  }
  /** Publishes the view only when something visible changed. */
  function publish() {
    const next = JSON.stringify(view());
    if (next === lastView) return;
    lastView = next;
    notify('setPassives', JSON.parse(next));
  }
  /** Records one passive event for the monitor. */
  function record(name, def, level = 'info', details = {}) {
    notify('event', {
      type: 'script',
      source: 'script',
      name,
      level,
      details: { passive: def.name, ...details },
    });
  }
  /** Wraps the player so a handler cannot exceed its declared action budget. */
  function budgeted(def) {
    let used = 0;
    const limited = { ...player };
    for (const method of actionMethods) {
      const original = player[method];
      if (typeof original !== 'function') continue;
      limited[method] = async (...args) => {
        if (++used > def.maxActions)
          return { status: 'unknown', reason: 'passive-action-budget', requestSent: false };
        return original(...args);
      };
    }
    return Object.freeze(limited);
  }
  /** Runs one fired handler to completion under its time limit. */
  async function execute(entry, event) {
    const { def } = entry;
    running = entry;
    entry.fires++;
    entry.lastFiredAt = now();
    entry.lastFire = entry.lastFiredAt;
    entry.keys.set(event.key, entry.lastFiredAt);
    publish();
    record('passive-fired', def, 'info', { key: event.key });
    const controller = new AbortController();
    const forward = () => controller.abort();
    signal.addEventListener('abort', forward, { once: true });
    const limit = setTimeout(() => controller.abort(), def.maxRunMs);
    entry.controller = controller;
    try {
      await gate.runExclusive({ emergency: def.priority === 'emergency' }, () =>
        entry.run(budgeted(def), controller.signal, Object.freeze({ ...event })),
      );
      record('passive-ended', def, 'success', { key: event.key });
    } catch {
      if (!controller.signal.aborted) record('passive-failed', def, 'error', { key: event.key });
      else record('passive-stopped', def, 'warning', { key: event.key });
    } finally {
      clearTimeout(limit);
      signal.removeEventListener('abort', forward);
      entry.controller = null;
      running = null;
      publish();
    }
  }
  /** Total count of each named item currently in the backpack, or null while it is not known. */
  function readBackpack() {
    const view = player.inventory?.().backpack;
    if (
      !view ||
      view.status !== 'known' ||
      view.slots.some((slot) => typeof slot.name !== 'string')
    )
      return null;
    const counts = new Map();
    for (const slot of view.slots) {
      const key = slot.name.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + slot.count);
    }
    return counts;
  }
  /** Queues an event unless the same speaker or item is already waiting or the queue is full. */
  function enqueue(entry, event) {
    if (entry.queue.some((queued) => queued.key === event.key) || entry.queue.length >= maxQueued) {
      entry.suppressed++;
      return;
    }
    entry.queue.push(event);
  }
  /** One evaluation pass: read new chat, queue fired triggers, start at most one handler. */
  function tick() {
    if (signal.aborted) return;
    try {
      const chat = player.publicChat(cursor ?? 0);
      if (chat.status === 'known') {
        const lines = cursor === null ? [] : chat.messages;
        const last = chat.messages.at(-1);
        if (last) cursor = last.seq;
        else cursor ??= 0;
        for (const line of lines) {
          for (const entry of equipped.values()) {
            if (entry.def.trigger.kind !== 'public-chat-mention') continue;
            if (line.local || !mentions(line.text, selfName)) continue;
            const key = String(line.sender).toLowerCase();
            const at = now();
            const lastKey = entry.keys.get(key);
            if (
              (entry.lastFire !== undefined && at - entry.lastFire < entry.def.cooldownMs) ||
              (lastKey !== undefined && at - lastKey < entry.def.keyCooldownMs) ||
              entry.queue.some((queued) => queued.key === key) ||
              entry.queue.length >= maxQueued
            ) {
              entry.suppressed++;
              continue;
            }
            entry.queue.push({ sender: line.sender, text: line.text, key });
          }
        }
      }
      const counts = readBackpack();
      if (counts) {
        for (const entry of equipped.values()) {
          if (entry.def.trigger.kind !== 'inventory-gain') continue;
          const item = entry.def.trigger.item.toLowerCase();
          const gained = (counts.get(item) ?? 0) - (backpack?.get(item) ?? 0);
          // The first reading is a baseline: items already carried are not a gain.
          if (backpack && gained > 0)
            enqueue(entry, { item: entry.def.trigger.item, gained, key: item });
        }
        backpack = counts;
      }
      if (!running && !gate.busy()) {
        const ready = [...equipped.values()].filter((entry) => entry.queue.length > 0);
        ready.sort(
          (a, b) => Number(b.def.priority === 'emergency') - Number(a.def.priority === 'emergency'),
        );
        const next = ready[0];
        if (next) void execute(next, next.queue.shift());
      }
      publish();
    } catch {
      // A failed pass is retried on the next tick; it never reaches the game session.
    }
  }
  return Object.freeze({
    view,
    /** Equips one catalogued passive into a free slot. */
    async equip(name) {
      const def = defs.get(name);
      if (!def) throw new Error('UNKNOWN_PASSIVE');
      if (equipped.has(name)) throw new Error('PASSIVE_ALREADY_EQUIPPED');
      if (equipped.size >= slots) throw new Error('NO_FREE_SLOT');
      const taken = triggerKey(def.trigger);
      if ([...equipped.values()].some((entry) => triggerKey(entry.def.trigger) === taken))
        throw new Error('TRIGGER_TAKEN');
      const loaded = await load(name);
      if (equipped.size >= slots || equipped.has(name)) throw new Error('NO_FREE_SLOT');
      equipped.set(name, {
        def,
        run: loaded.run,
        queue: [],
        keys: new Map(),
        fires: 0,
        suppressed: 0,
        lastFiredAt: null,
        lastFire: undefined,
        controller: null,
      });
      publish();
    },
    /** Removes one passive, stopping its handler if it is running. */
    unequip(name) {
      const entry = equipped.get(name);
      if (!entry) throw new Error('PASSIVE_NOT_EQUIPPED');
      entry.controller?.abort();
      equipped.delete(name);
      publish();
    },
    /** Starts evaluating triggers. */
    start() {
      if (timer) return;
      timer = setInterval(tick, interval);
      timer.unref?.();
      publish();
    },
    /** Stops evaluating and aborts any running handler. */
    stop() {
      clearInterval(timer);
      timer = null;
      for (const entry of equipped.values()) entry.controller?.abort();
    },
    /** Runs one evaluation pass now; used by tests. */
    tick,
  });
}
