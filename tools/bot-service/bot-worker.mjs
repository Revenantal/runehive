import { createHash, randomUUID } from 'node:crypto';
import { runFormalClient } from '../headless-client/run.mjs';
import { parseControlRequest } from './control-requests.mjs';
import { createWorkerMonitor } from './worker-monitor.mjs';

let started = false;
let finished = false;
let workerMonitor;
const recoveryRequests = new Map();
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
  if (started && !finished) process.kill(process.pid, 'SIGTERM');
  else if (!started) process.exitCode = 1;
});

process.on('message', async (input) => {
  if (started) {
    if (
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
      (input.dev !== null &&
        input.dev !== undefined &&
        (!input.monitor ||
          typeof input.dev.account !== 'string' ||
          typeof input.dev.password !== 'string'))
    )
      throw new Error('INVALID_WORKER_REQUEST');
    dev = input.dev ?? null;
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
        // Held only in this worker's memory, handed over the private start message.
        ...(dev ? { RUNEHIVE_DEV_ACCOUNT: dev.account, RUNEHIVE_DEV_PASSWORD: dev.password } : {}),
      },
      services: {
        ...(workerMonitor ? { startAttachment: async () => workerMonitor } : {}),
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
