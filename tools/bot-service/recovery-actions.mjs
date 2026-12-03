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
        keys !== (settled ? 'id,kind,result,target' : 'id,kind,target') ||
        Object.keys(action.target ?? {})
          .sort()
          .join(',') !== 'level,x,z'
      )
        return false;
      validateWalkIntent(action.id, action.target);
    } else if (action.kind === 'say') {
      if (keys !== (settled ? 'id,kind,result' : 'id,kind')) return false;
      validateChatIntent(action.id);
    } else return false;
    if (!settled) return true;
    const result = action.result;
    if (!result || Object.keys(result).sort().join(',') !== 'reason,requestSent,status')
      return false;
    const original = {
      ...result,
      status: result.status === 'not-sent' ? 'unknown' : result.status,
    };
    const classified =
      action.kind === 'walk' ? classifyWalkOutcome(original) : classifyChatOutcome(original);
    return JSON.stringify(classified) === JSON.stringify(result);
  } catch {
    return false;
  }
}
