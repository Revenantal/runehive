import { actionMethods } from './action-gate.mjs';
import { describeTrigger, loadEventScript, triggerKey } from './event-script-catalogue.mjs';
import { withScriptHelpers } from './script-helpers.mjs';

const tickMs = 250;
const maxQueued = 4;

/**
 * Runs equipped event scripts: the host reads each one's declared trigger against what the
 * character perceives, and only a fired trigger starts its handler. At most `slots` can be
 * equipped and one handler runs at a time.
 */
export function createEventScriptRunner({
  player,
  gate,
  catalogue,
  selfName,
  notify,
  signal,
  slots = 8,
  load = loadEventScript,
  now = Date.now,
  interval = tickMs,
}) {
  const defs = new Map(catalogue.map((def) => [def.name, def]));
  const equipped = new Map();
  let cursor = null;
  let levelCursor = null;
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
              ? entry.started
                ? 'running'
                : 'queued'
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
    notify('setEventScripts', JSON.parse(next));
  }
  /** Records one event-script event for the monitor. */
  function record(name, def, level = 'info', details = {}) {
    notify('event', {
      type: 'script',
      source: 'script',
      name,
      level,
      details: { eventScript: def.name, ...details },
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
          return { status: 'unknown', reason: 'event-script-action-budget', requestSent: false };
        return original(...args);
      };
    }
    return Object.freeze(limited);
  }
  /** Runs one fired handler to completion under its time limit. */
  async function execute(entry, event) {
    const { def } = entry;
    running = entry;
    entry.started = false;
    entry.fires++;
    entry.lastFiredAt = now();
    publish();
    record('event-script-fired', def, 'info', { key: event.key });
    const controller = new AbortController();
    const forward = () => controller.abort();
    signal.addEventListener('abort', forward, { once: true });
    const limit = setTimeout(() => controller.abort(), def.maxRunMs);
    entry.controller = controller;
    try {
      const result = await gate.runExclusive(
        { emergency: def.priority === 'emergency', signal: controller.signal },
        () => {
          entry.started = true;
          publish();
          return entry.run(
            withScriptHelpers(budgeted(def), controller.signal),
            controller.signal,
            Object.freeze({ ...event }),
          );
        },
      );
      record('event-script-ended', def, result?.status === 'warning' ? 'warning' : 'success', {
        key: event.key,
        ...(typeof result?.message === 'string' ? { message: result.message.slice(0, 200) } : {}),
      });
    } catch {
      if (!controller.signal.aborted)
        record('event-script-failed', def, 'error', { key: event.key });
      else record('event-script-stopped', def, 'warning', { key: event.key });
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
  /** Queues an event unless the bounded queue is full. */
  function enqueue(entry, event) {
    if (entry.queue.length >= maxQueued) {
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
            if (entry.def.trigger.kind !== 'public-chat-message') continue;
            if (line.local) continue;
            const key = String(line.sender).toLowerCase();
            if (entry.queue.length >= maxQueued) {
              entry.suppressed++;
              continue;
            }
            entry.queue.push({
              sender: line.sender,
              text: line.text,
              selfName,
              seq: line.seq,
              key,
            });
          }
        }
      }
      const levels = player.levelChanges?.(levelCursor ?? 0);
      if (levels?.status === 'known') {
        const changes = levelCursor === null ? [] : levels.events;
        if (levelCursor !== null && levels.missed) {
          for (const entry of equipped.values()) {
            if (entry.def.trigger.kind === 'skill-level-change') {
              entry.suppressed++;
              record('event-script-evidence-lost', entry.def, 'warning');
            }
          }
        }
        const last = levels.events.at(-1);
        if (last) levelCursor = last.seq;
        else levelCursor ??= 0;
        for (const change of changes) {
          for (const entry of equipped.values()) {
            if (entry.def.trigger.kind === 'skill-level-change')
              enqueue(entry, { ...change, key: String(change.skill) });
          }
        }
      }
      const counts = readBackpack();
      if (counts) {
        for (const entry of equipped.values()) {
          if (entry.def.trigger.kind !== 'inventory') continue;
          const item = entry.def.trigger.item.toLowerCase();
          const before = backpack?.get(item) ?? 0;
          const after = counts.get(item) ?? 0;
          // A first or recovered reading is a baseline, not a fabricated change.
          if (backpack && after !== before)
            enqueue(entry, {
              item: entry.def.trigger.item,
              before,
              after,
              delta: after - before,
              key: item,
            });
        }
        backpack = counts;
      } else backpack = null;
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
    /** Equips one catalogued event script into a free slot. */
    async equip(name) {
      const def = defs.get(name);
      if (!def) throw new Error('UNKNOWN_PASSIVE');
      if (equipped.has(name)) throw new Error('EVENT_SCRIPT_ALREADY_EQUIPPED');
      if (equipped.size >= slots) throw new Error('NO_FREE_SLOT');
      const taken = triggerKey(def.trigger);
      if ([...equipped.values()].some((entry) => triggerKey(entry.def.trigger) === taken))
        throw new Error('TRIGGER_TAKEN');
      const loaded = await load(name);
      if (equipped.size >= slots || equipped.has(name)) throw new Error('NO_FREE_SLOT');
      if ([...equipped.values()].some((entry) => triggerKey(entry.def.trigger) === taken))
        throw new Error('TRIGGER_TAKEN');
      equipped.set(name, {
        def,
        run: loaded.run,
        queue: [],
        fires: 0,
        suppressed: 0,
        lastFiredAt: null,
        controller: null,
      });
      publish();
    },
    /** Removes one event script, stopping its handler if it is running. */
    unequip(name) {
      const entry = equipped.get(name);
      if (!entry) throw new Error('EVENT_SCRIPT_NOT_EQUIPPED');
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
