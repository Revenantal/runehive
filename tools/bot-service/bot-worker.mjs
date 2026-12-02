import { createHash } from 'node:crypto';
import { runFormalClient } from '../headless-client/run.mjs';
import { parseControlRequest } from './control-requests.mjs';
import { createWorkerMonitor } from './worker-monitor.mjs';

let started = false;
let finished = false;
let workerMonitor;
/** Sends a bounded lifecycle update only while the parent is connected. */
function report(message) {
  if (process.connected) process.send(message, () => {});
}

process.on('disconnect', () => {
  if (started && !finished) process.kill(process.pid, 'SIGTERM');
  else if (!started) process.exitCode = 1;
});

process.on('message', async (input) => {
  if (started) {
    if (input?.type === 'monitor-stop') {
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
          status: result?.status === 'sent' ? 'sent' : 'done',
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
  try {
    if (
      !input ||
      input.type !== 'start' ||
      typeof input.monitor !== 'boolean' ||
      typeof input.debug !== 'boolean' ||
      (input.debug && !input.monitor)
    )
      throw new Error('INVALID_WORKER_REQUEST');
    request = parseControlRequest(input.request);
    monitorEnabled = input.monitor;
    debugEnabled = input.debug;
    if (request.command !== 'bot-start') throw new Error('INVALID_WORKER_REQUEST');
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
      env: {
        ...process.env,
        RUNEHIVE_EXPERIMENT_ACCOUNT: request.name,
        RUNEHIVE_EXPERIMENT_PASSWORD: request.password,
      },
      services: {
        ...(workerMonitor ? { startAttachment: async () => workerMonitor } : {}),
        deviceId:
          createHash('sha256')
            .update(request.name.toLowerCase().replaceAll('_', ' '))
            .digest()
            .readUInt32BE() & 0x7fffffff,
        onConnected: () => report({ type: 'connected' }),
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
