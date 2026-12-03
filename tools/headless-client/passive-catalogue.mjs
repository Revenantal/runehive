/** The only passive scripts that can be equipped; each exports `passive` metadata and `run`. */
export const passiveNames = Object.freeze([
  'chat/reply-when-named.mjs',
  'inventory/bury-bones.mjs',
]);

/** How many passive scripts one bot can have equipped at once. */
export const passiveSlots = 8;

/** Trigger kinds the host can evaluate. A script declares one as data and never evaluates it. */
export const triggerKinds = Object.freeze(['public-chat-mention', 'inventory-gain']);

/** Which item names an `inventory-gain` trigger may declare. */
const itemNamePattern = /^[A-Za-z0-9][A-Za-z0-9 '-]{0,39}$/;

/** Validates a declared trigger and returns a frozen copy, or null if it is not allowed. */
function checkTrigger(trigger) {
  if (trigger?.kind === 'public-chat-mention') return Object.freeze({ kind: trigger.kind });
  if (trigger?.kind === 'inventory-gain' && itemNamePattern.test(trigger.item ?? ''))
    return Object.freeze({ kind: trigger.kind, item: trigger.item });
  return null;
}

/**
 * What a trigger watches. Only one equipped passive may watch each target, so two handlers can
 * never fight over the same event.
 */
export function triggerKey(trigger) {
  return trigger.kind === 'inventory-gain'
    ? `inventory-gain:${trigger.item.toLowerCase()}`
    : `${trigger.kind}:self`;
}

/** A short human description of a trigger, for the monitor. */
export function describeTrigger(trigger) {
  return trigger.kind === 'inventory-gain'
    ? `${trigger.item} enters the backpack`
    : "another player says this character's name";
}
const priorities = new Set(['normal', 'emergency']);

/** Checks a script's declared metadata and returns a frozen, bounded copy. */
export function validatePassive(name, meta) {
  const bounded = (value, min, max, fallback) =>
    value === undefined
      ? fallback
      : Number.isSafeInteger(value) && value >= min && value <= max
        ? value
        : null;
  const cooldownMs = bounded(meta?.cooldownMs, 0, 3600000, 5000);
  const keyCooldownMs = bounded(meta?.keyCooldownMs, 0, 3600000, 60000);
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
    [cooldownMs, keyCooldownMs, maxRunMs, maxActions].includes(null)
  )
    throw new Error('INVALID_PASSIVE');
  return Object.freeze({
    name,
    label: meta.label,
    description: meta.description,
    priority: meta.priority,
    trigger: checkTrigger(meta.trigger),
    cooldownMs,
    keyCooldownMs,
    maxRunMs,
    maxActions,
  });
}

/** Loads one passive script's code, source and validated metadata, or refuses an unknown name. */
export async function loadPassive(name) {
  if (typeof name !== 'string' || !passiveNames.includes(name)) throw new Error('UNKNOWN_PASSIVE');
  const url = new URL(`./passives/${name}`, import.meta.url);
  const module = await import(url.href);
  if (typeof module.run !== 'function') throw new Error('INVALID_PASSIVE');
  return { ...validatePassive(name, module.passive), run: module.run };
}

/** Loads every catalogued passive's metadata. */
export async function loadPassiveCatalogue() {
  return Promise.all(passiveNames.map((name) => loadPassive(name)));
}
