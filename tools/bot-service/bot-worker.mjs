import { createHash, randomUUID } from 'node:crypto';
import { runFormalClient } from '../headless-client/run.mjs';
import { parseControlRequest } from './control-requests.mjs';
import { createWorkerMonitor } from './worker-monitor.mjs';

let started = false;
let finished = false;
let workerMonitor;
const recoveryRequests = new Map();
const grantRequests = new Map();
/** Sends only the item request and durable action id; staff credentials remain in the host. */
function requestGrant({ actionId, item, count, signal }) {
  if (!process.connected || signal.aborted || grantRequests.size >= 1)
    return Promise.resolve({ status: 'unknown', stage: 'before-command' });
  const requestId = randomUUID();
  return new Promise((resolve) => {
    const finish = (result, cancel = false) => {
      if (!grantRequests.delete(requestId)) return;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (cancel) report({ type: 'dev-grant-cancel', requestId });
      resolve(result);
    };
    const onAbort = () => finish({ status: 'unknown', stage: 'cancelled' }, true);
    const timer = setTimeout(onAbort, 16000);
    grantRequests.set(requestId, { finish });
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      process.send({ type: 'dev-grant', requestId, actionId, item, count }, (error) => {
        if (error) finish({ status: 'unknown', stage: 'before-command' }, true);
      });
    } catch {
      finish({ status: 'unknown', stage: 'before-command' }, true);
    }
    if (signal.aborted) onAbort();
  });
}
/** Waits for a bounded durable-write acknowledgement before continuing. */
function recoveryRequest(type, message) {
  if (!process.connected || recoveryRequests.size >= 32)
    return Promise.reject(new Error('RECOVERY_UNAVAILABLE'));
  const requestId = randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      recoveryRequests.delete(requestId);
      reject(new Error('RECOVERY_UNAVAILABLE'));
    }, 3000);
    recoveryRequests.set(requestId, { resolve, reject, timer, responseType: `${type}-response` });
    try {
      process.send({ type, requestId, ...message }, (error) => {
        if (!error) return;
        const pending = recoveryRequests.get(requestId);
        if (!pending) return;
        recoveryRequests.delete(requestId);
        clearTimeout(timer);
        reject(new Error('RECOVERY_UNAVAILABLE'));
      });
    } catch {
      recoveryRequests.delete(requestId);
      clearTimeout(timer);
      reject(new Error('RECOVERY_UNAVAILABLE'));
    }
  });
}
/** Sends a bounded lifecycle update only while the parent is connected. */
function report(message) {
  if (process.connected) process.send(message, () => {});
}

process.on('disconnect', () => {
  for (const pending of recoveryRequests.values()) {
    clearTimeout(pending.timer);
    pending.reject(new Error('RECOVERY_UNAVAILABLE'));
  }
  recoveryRequests.clear();
  for (const pending of grantRequests.values())
    pending.finish({ status: 'unknown', stage: 'cancelled' });
  if (started && !finished) process.kill(process.pid, 'SIGTERM');
  else if (!started) process.exitCode = 1;
});

process.on('message', async (input) => {
  if (started) {
    if (input?.type === 'dev-grant-response' && typeof input.requestId === 'string') {
      const result = input.result;
      grantRequests.get(input.requestId)?.finish(
        result?.status === 'submitted'
          ? {
              status: 'submitted',
              ...(Number.isSafeInteger(result.expectedItem) &&
              result.expectedItem >= 0 &&
              result.expectedItem <= 65534
                ? { expectedItem: result.expectedItem }
                : {}),
            }
          : { status: 'unknown', stage: 'command' },
      );
    } else if (
      [
        'recovery-walk-response',
        'recovery-chat-response',
        'recovery-interaction-response',
      ].includes(input?.type) &&
      typeof input.requestId === 'string'
    ) {
      const pending = recoveryRequests.get(input.requestId);
      if (!pending || pending.responseType !== input.type) return;
      recoveryRequests.delete(input.requestId);
      clearTimeout(pending.timer);
      if (input.ok === true && typeof input.settled === 'boolean') pending.resolve(input.settled);
      else pending.reject(new Error('RECOVERY_UNAVAILABLE'));
    } else if (input?.type === 'monitor-stop') {
      await workerMonitor?.stop();
    } else if (
      input?.type === 'monitor-command' &&
      typeof input.id === 'string' &&
      /^[a-f0-9-]{36}$/.test(input.id)
    ) {
      try {
        const result = await workerMonitor?.command(input.command);
        report({
          type: 'monitor-response',
          id: input.id,
          ok: true,
          status:
            typeof result?.status === 'string' && /^[a-z-]{1,30}$/.test(result.status)
              ? result.status
              : 'done',
        });
      } catch {
        report({ type: 'monitor-response', id: input.id, ok: false });
      }
    }
    return;
  }
  let request;
  let monitorEnabled;
  let debugEnabled;
  let dev;
  try {
    if (
      !input ||
      input.type !== 'start' ||
      typeof input.monitor !== 'boolean' ||
      typeof input.debug !== 'boolean' ||
      typeof input.recovery !== 'boolean' ||
      (input.debug && !input.monitor) ||
      typeof input.dev !== 'boolean' ||
      (input.dev && !input.monitor)
    )
      throw new Error('INVALID_WORKER_REQUEST');
    dev = input.dev;
    request = parseControlRequest(input.request);
    monitorEnabled = input.monitor;
    debugEnabled = input.debug;
    if (
      (input.recovery && request.command !== 'bot-recover') ||
      (!input.recovery && request.command !== 'bot-start') ||
      (input.recovery && (!input.monitor || input.debug || dev))
    )
      throw new Error('INVALID_WORKER_REQUEST');
  } catch {
    report({ type: 'failed' });
    process.disconnect();
    return;
  }
  started = true;
  if (monitorEnabled)
    workerMonitor = createWorkerMonitor({
      send: (message, callback) => process.send(message, callback),
    });
  try {
    await runFormalClient({
      monitorEnabled,
      debugEnabled,
      recovery: input.recovery,
      devGrants: Boolean(dev),
      env: {
        ...process.env,
        RUNEHIVE_EXPERIMENT_ACCOUNT: request.name,
        RUNEHIVE_EXPERIMENT_PASSWORD: request.password,
      },
      services: {
        ...(workerMonitor ? { startAttachment: async () => workerMonitor } : {}),
        ...(dev ? { sendDevGrant: requestGrant } : {}),
        deviceId:
          createHash('sha256')
            .update(request.name.toLowerCase().replaceAll('_', ' '))
            .digest()
            .readUInt32BE() & 0x7fffffff,
        onConnected: () => report({ type: 'connected' }),
        onRecoveryPosition: (tile) => {
          if (input.recovery)
            report({
              type: 'recovery-position',
              tile: { x: tile.x, z: tile.z, level: tile.level },
            });
        },
        onAction: () => {
          if (!process.connected) throw new Error('SUPERVISOR_UNAVAILABLE');
          report({ type: 'action-attempted' });
        },
        beforeWalk: async (target) => {
          const actionId = randomUUID();
          await recoveryRequest('recovery-walk', {
            operation: 'begin',
            actionId,
            target: { x: target?.x, z: target?.z, level: target?.level },
          });
          return actionId;
        },
        interruptWalk: (actionId) =>
          recoveryRequest('recovery-walk', { operation: 'interrupt', actionId }),
        afterWalk: (actionId, outcome) =>
          recoveryRequest('recovery-walk', {
            operation: 'finish',
            actionId,
            outcome: {
              status: outcome?.status,
              reason: outcome?.reason,
              requestSent: outcome?.requestSent,
            },
          }),
        beforeChat: async () => {
          const actionId = randomUUID();
          await recoveryRequest('recovery-chat', { operation: 'begin', actionId });
          return actionId;
        },
        afterChat: (actionId, outcome) =>
          recoveryRequest('recovery-chat', {
            operation: 'finish',
            actionId,
            outcome: {
              status: outcome?.status,
              reason: outcome?.reason,
              requestSent: outcome?.requestSent,
            },
          }),
        beforeInteraction: async (category) => {
          const actionId = randomUUID();
          await recoveryRequest('recovery-interaction', {
            operation: 'begin',
            actionId,
            category,
          });
          return actionId;
        },
        afterInteraction: (actionId, outcome) =>
          recoveryRequest('recovery-interaction', {
            operation: 'finish',
            actionId,
            outcome: {
              status: outcome?.status,
              reason: outcome?.reason,
              requestSent: outcome?.requestSent,
            },
          }),
        onLogout: (status) => report({ type: 'logout', status }),
      },
    });
    report({ type: 'finished' });
  } catch {
    report({ type: 'failed' });
  } finally {
    finished = true;
    if (process.connected) process.disconnect();
  }
});
