/** The only event scripts that can be equipped; each exports `eventScript` metadata and `run`. */
export const eventScriptNames = Object.freeze([
  'chat/reply-when-named.mjs',
  'inventory/bury-bones.mjs',
]);

/** How many event scripts one bot can have equipped at once. */
export const eventScriptSlots = 8;

/** Trigger kinds the host can evaluate. A script declares one as data and never evaluates it. */
export const triggerKinds = Object.freeze([
  'public-chat-message',
  'inventory',
  'skill-level-change',
]);

/** Which item names an `inventory` trigger may declare. */
const itemNamePattern = /^[A-Za-z0-9][A-Za-z0-9 '-]{0,39}$/;

/** Validates a declared trigger and returns a frozen copy, or null if it is not allowed. */
function checkTrigger(trigger) {
  if (trigger?.kind === 'public-chat-message' || trigger?.kind === 'skill-level-change')
    return Object.freeze({ kind: trigger.kind });
  if (trigger?.kind === 'inventory' && itemNamePattern.test(trigger.item ?? ''))
    return Object.freeze({ kind: trigger.kind, item: trigger.item });
  return null;
}

/**
 * What a trigger watches. Only one equipped event script may watch each target, so two handlers can
 * never fight over the same event.
 */
export function triggerKey(trigger) {
  return trigger.kind === 'inventory'
    ? `inventory:${trigger.item.toLowerCase()}`
    : `${trigger.kind}:self`;
}

/** A short human description of a trigger, for the monitor. */
export function describeTrigger(trigger) {
  if (trigger.kind === 'inventory') return `${trigger.item} changes in the backpack`;
  if (trigger.kind === 'skill-level-change') return 'an observed base skill level changes';
  return 'another player sends a public message';
}
const priorities = new Set(['normal', 'emergency']);

/** Checks a script's declared metadata and returns a frozen, bounded copy. */
export function validateEventScript(name, meta) {
  const bounded = (value, min, max, fallback) =>
    value === undefined
      ? fallback
      : Number.isSafeInteger(value) && value >= min && value <= max
        ? value
        : null;
  const maxRunMs = bounded(meta?.maxRunMs, 1000, 300000, 30000);
  const maxActions = bounded(meta?.maxActions, 1, 50, 10);
  if (
    !meta ||
    typeof meta.label !== 'string' ||
    meta.label.length < 1 ||
    meta.label.length > 60 ||
    typeof meta.description !== 'string' ||
    meta.description.length > 300 ||
    !priorities.has(meta.priority) ||
    !checkTrigger(meta.trigger) ||
    [maxRunMs, maxActions].includes(null)
  )
    throw new Error('INVALID_PASSIVE');
  return Object.freeze({
    name,
    label: meta.label,
    description: meta.description,
    priority: meta.priority,
    trigger: checkTrigger(meta.trigger),
    maxRunMs,
    maxActions,
  });
}

/** Loads one event script's code, source and validated metadata, or refuses an unknown name. */
export async function loadEventScript(name) {
  if (typeof name !== 'string' || !eventScriptNames.includes(name))
    throw new Error('UNKNOWN_PASSIVE');
  const url = new URL(`./event-scripts/${name}`, import.meta.url);
  const module = await import(url.href);
  if (typeof module.run !== 'function') throw new Error('INVALID_PASSIVE');
  return { ...validateEventScript(name, module.eventScript), run: module.run };
}

/** Loads every catalogued event script's metadata. */
export async function loadEventScriptCatalogue() {
  return Promise.all(eventScriptNames.map((name) => loadEventScript(name)));
}
