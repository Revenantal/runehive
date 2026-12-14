const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const unsentReasons = new Set([
  'walking-not-prepared',
  'cancelled-before-request',
  'scene-or-position-unavailable',
  'unsupported-level',
  'invalid-scene-origin',
  'unsupported-scene-or-destination',
  'no-route-in-scene',
  'already-observed-at-destination',
  'route-exceeds-packet-limit',
  'state-changed-before-request',
  'action-unresolved',
]);
const completedReasons = new Set(['arrival-observed', 'already-observed-at-destination']);
const unsentChatReasons = new Set([
  'rate-limited',
  'invalid-text',
  'session-busy',
  'cancelled-before-request',
]);

/** Validates a host-declared walk target without retaining arbitrary script input. */
export function validateWalkIntent(id, target) {
  if (
    typeof id !== 'string' ||
    !uuid.test(id) ||
    !target ||
    typeof target !== 'object' ||
    ![target.x, target.z, target.level].every(Number.isSafeInteger) ||
    target.x < 0 ||
    target.x > 16383 ||
    target.z < 0 ||
    target.z > 16383 ||
    target.level < 0 ||
    target.level > 3
  )
    throw new Error('INVALID_RECOVERY_ACTION');
  return { id, kind: 'walk', target: { x: target.x, z: target.z, level: target.level } };
}

/** Validates a chat intent without recording its untrusted text. */
export function validateChatIntent(id) {
  if (typeof id !== 'string' || !uuid.test(id)) throw new Error('INVALID_RECOVERY_ACTION');
  return { id, kind: 'say' };
}

export const interactionCategories = Object.freeze([
  'npc',
  'dialogue',
  'inventory',
  'debug-grant',
  'location',
  'location-level-up',
  'ground-item',
  'interface',
]);
const reasonPattern = /^[a-z0-9-]{1,60}$/;

/** Validates an interaction intent: only a fixed category, never targets or script text. */
export function validateInteractionIntent(id, category) {
  if (typeof id !== 'string' || !uuid.test(id) || !interactionCategories.includes(category))
    throw new Error('INVALID_RECOVERY_ACTION');
  return { id, kind: 'interact', category };
}

/**
 * Settles an interaction only on recognized evidence: a request proven unsent, or an expected
 * observation after a sent request. An observation is never proof that game activity stopped.
 * Unknown outcomes after a send stay pending.
 */
export function classifyInteractionOutcome(outcome) {
  if (
    !outcome ||
    typeof outcome !== 'object' ||
    typeof outcome.requestSent !== 'boolean' ||
    typeof outcome.reason !== 'string' ||
    !reasonPattern.test(outcome.reason)
  )
    return null;
  if (outcome.status === 'unknown' && !outcome.requestSent)
    return { status: 'not-sent', reason: outcome.reason, requestSent: false };
  if (outcome.status === 'completed' && outcome.requestSent)
    return { status: 'observed', reason: outcome.reason, requestSent: true };
  // The server said it cannot reach the target, which ends the interaction.
  if (
    outcome.status === 'unknown' &&
    outcome.requestSent &&
    outcome.reason === 'cannot-reach-reported'
  )
    return { status: 'server-refused', reason: outcome.reason, requestSent: true };
  return null;
}

/** Records a written chat request as sent, never as delivered or observed. */
export function classifyChatOutcome(outcome) {
  if (
    !outcome ||
    typeof outcome !== 'object' ||
    typeof outcome.requestSent !== 'boolean' ||
    typeof outcome.reason !== 'string'
  )
    return null;
  if (outcome.status === 'sent' && outcome.reason === 'written' && outcome.requestSent)
    return { status: 'sent', reason: 'written', requestSent: true };
  if (outcome.status === 'unknown' && !outcome.requestSent && unsentChatReasons.has(outcome.reason))
    return { status: 'not-sent', reason: outcome.reason, requestSent: false };
  return null;
}

/** Classifies only the walking outcomes whose evidence supports a safe settled result. */
export function classifyWalkOutcome(outcome) {
  if (
    !outcome ||
    typeof outcome !== 'object' ||
    typeof outcome.requestSent !== 'boolean' ||
    typeof outcome.reason !== 'string'
  )
    return null;
  if (
    outcome.status === 'completed' &&
    completedReasons.has(outcome.reason) &&
    (outcome.reason === 'already-observed-at-destination'
      ? !outcome.requestSent
      : outcome.requestSent)
  )
    return { status: 'completed', reason: outcome.reason, requestSent: outcome.requestSent };
  if (outcome.status === 'unknown' && !outcome.requestSent && unsentReasons.has(outcome.reason))
    return { status: 'not-sent', reason: outcome.reason, requestSent: false };
  return null;
}

/** Validates one fresh-session destination observation. */
export function validStoredObservation(observation) {
  try {
    if (
      !observation ||
      Object.keys(observation).sort().join(',') !== 'actionId,kind,observationRun,tile' ||
      observation.kind !== 'destination-observed' ||
      !uuid.test(observation.observationRun)
    )
      return false;
    validateWalkIntent(observation.actionId, observation.tile);
    return Object.keys(observation.tile).sort().join(',') === 'level,x,z';
  } catch {
    return false;
  }
}

/** Checks a bounded persisted action record and rejects unrecognized evidence. */
export function validStoredAction(action, settled) {
  try {
    if (!action || typeof action !== 'object') return false;
    const keys = Object.keys(action).sort().join(',');
    if (action.kind === 'walk') {
      if (
        keys !==
          (settled
            ? 'id,kind,result,target'
            : action.interrupted === true
              ? 'id,interrupted,kind,target'
              : 'id,kind,target') ||
        Object.keys(action.target ?? {})
          .sort()
          .join(',') !== 'level,x,z'
      )
        return false;
      validateWalkIntent(action.id, action.target);
    } else if (action.kind === 'say') {
      if (keys !== (settled ? 'id,kind,result' : 'id,kind')) return false;
      validateChatIntent(action.id);
    } else if (action.kind === 'interact') {
      if (keys !== (settled ? 'category,id,kind,result' : 'category,id,kind')) return false;
      validateInteractionIntent(action.id, action.category);
    } else return false;
    if (!settled) return true;
    const result = action.result;
    if (!result || Object.keys(result).sort().join(',') !== 'reason,requestSent,status')
      return false;
    if (action.kind === 'walk' && result.status === 'superseded')
      return (
        [
          'later-walk-arrival-observed',
          'later-walk-request-sent',
          'later-interaction-observed',
        ].includes(result.reason) && result.requestSent === true
      );
    const original = {
      ...result,
      status:
        result.status === 'not-sent'
          ? 'unknown'
          : result.status === 'observed'
            ? 'completed'
            : result.status === 'server-refused'
              ? 'unknown'
              : result.status,
    };
    const classified =
      action.kind === 'walk'
        ? classifyWalkOutcome(original)
        : action.kind === 'interact'
          ? classifyInteractionOutcome(original)
          : classifyChatOutcome(original);
    return JSON.stringify(classified) === JSON.stringify(result);
  } catch {
    return false;
  }
}
