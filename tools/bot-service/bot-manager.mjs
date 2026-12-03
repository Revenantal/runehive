import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseControlRequest } from './control-requests.mjs';

const workerPath = fileURLToPath(new URL('./bot-worker.mjs', import.meta.url));

/** Canonicalizes supported account names for duplicate-session prevention. */
function canonicalName(name) {
  if (
    typeof name !== 'string' ||
    name.length > 12 ||
    !/^[A-Za-z0-9]+(?:[ _][A-Za-z0-9]+)*$/.test(name)
  )
    throw new Error('UNSUPPORTED_ACCOUNT_NAME');
  return name.toLowerCase().replaceAll('_', ' ');
}

/** Removes inherited secrets before starting a trusted worker. */
function workerEnvironment() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/password|secret|credential|token|key/i.test(key),
    ),
  );
}

/** Starts a worker without putting its credentials in arguments or the environment. */
function launchWorker() {
  return fork(workerPath, [], {
    env: workerEnvironment(),
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
}

/** Coordinates isolated workers and preserves unknown outcomes on lost sessions. */
export function createBotManager({
  launch = launchWorker,
  now = Date.now,
  stopTimeoutMs = 8000,
  monitorEnabled = false,
  debugEnabled = false,
  devCredentials = null,
  onMonitorMessage = () => {},
} = {}) {
  const records = new Map();
  const attempts = [];
  let shuttingDown = false;

  /** Returns a credential-free snapshot of one run. */
  function snapshot(record) {
    return { name: record.name, run: record.run, state: record.state, logout: record.logout };
  }

  /** Starts one worker, enforcing duplicate and shared-address login limits. */
  function start(
    input,
    { run = randomUUID(), monitor = monitorEnabled, debug = debugEnabled } = {},
  ) {
    if (
      typeof run !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(run) ||
      typeof monitor !== 'boolean' ||
      typeof debug !== 'boolean' ||
      (debug && !monitor)
    )
      throw new Error('INVALID_WORKER_OPTIONS');
    const request = parseControlRequest(input);
    if (request.command !== 'bot-start') throw new Error('INVALID_CONTROL_REQUEST');
    if (shuttingDown) throw new Error('SERVICE_STOPPING');
    const key = canonicalName(request.name);
    const prior = records.get(key);
    if (prior && !prior.exited) throw new Error('BOT_ALREADY_ACTIVE');
    // A new worker cannot inherit the prior session's unresolved action gate. Do not silently
    // start gameplay after a connected worker lost its session without confirmed logout.
    if (prior?.connected && prior.logout !== 'closed') throw new Error('RECOVERY_REQUIRED');
    if ([...records.values()].filter((entry) => !entry.exited).length >= 8)
      throw new Error('BOT_LIMIT_REACHED');
    if (!prior && records.size >= 16) {
      const oldestStopped = [...records.entries()].find(
        ([, entry]) => entry.exited && (!entry.connected || entry.logout === 'closed'),
      );
      if (!oldestStopped) throw new Error('BOT_LIMIT_REACHED');
      records.delete(oldestStopped[0]);
    }
    const time = now();
    while (attempts.length && time - attempts[0] >= 60000) attempts.shift();
    if (attempts.length >= 29 || (attempts.length && time - attempts.at(-1) < 2000))
      throw new Error('LOGIN_RATE_LIMITED');
    attempts.push(time);
    const worker = launch();
    const record = {
      name: request.name,
      run,
      state: 'starting',
      logout: 'unknown',
      exited: false,
      connected: false,
      monitor,
      worker,
    };
    records.set(key, record);
    record.pending = new Map();
    worker.on('message', (message) => {
      if (record.exited || !message || typeof message !== 'object') return;
      if (message.type === 'monitor-response' && typeof message.id === 'string') {
        const pending = record.pending.get(message.id);
        if (pending) {
          record.pending.delete(message.id);
          clearTimeout(pending.timer);
          if (message.ok === true)
            pending.resolve({
              status:
                typeof message.status === 'string' && /^[a-z-]{1,30}$/.test(message.status)
                  ? message.status
                  : 'refused',
            });
          else pending.reject(new Error('MONITOR_COMMAND_FAILED'));
        }
      } else if (typeof message.type === 'string' && message.type.startsWith('monitor-')) {
        try {
          onMonitorMessage(snapshot(record), message);
        } catch {
          /* Monitoring cannot stop a bot. */
        }
      }
      if (message.type === 'connected') {
        record.connected = true;
        if (record.state === 'starting') record.state = 'running';
      }
      if (message.type === 'logout' && ['closed', 'unknown'].includes(message.status))
        record.logout = message.status;
      if (message.type === 'failed') record.state = 'failed';
    });
    worker.on('error', () => {
      if (!record.exited) record.state = 'failed';
    });
    worker.once('exit', () => {
      record.exited = true;
      if (record.state !== 'failed') record.state = 'stopped';
      for (const pending of record.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error('MONITOR_COMMAND_UNKNOWN'));
      }
      record.pending.clear();
      try {
        onMonitorMessage(snapshot(record), { type: 'worker-exit' });
      } catch {
        /* Worker is already stopped. */
      }
    });
    try {
      worker.send(
        { type: 'start', request, monitor, debug, dev: monitor ? devCredentials : null },
        (error) => {
          if (error && !record.exited) {
            record.state = 'failed';
            worker.kill('SIGTERM');
          }
        },
      );
    } catch {
      record.state = 'failed';
      worker.kill('SIGTERM');
    }
    return snapshot(record);
  }

  /** Stops a named worker and reports only the logout outcome it actually observed. */
  async function stop(name) {
    const key = canonicalName(name);
    const record = records.get(key);
    if (!record) throw new Error('BOT_NOT_FOUND');
    if (record.exited) return snapshot(record);
    record.state = 'stopping';
    await new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        record.worker.removeListener('exit', onExit);
        record.worker.kill('SIGKILL');
        resolve();
      }, stopTimeoutMs);
      /** Finishes the wait when the worker exits. */
      function onExit() {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      }
      record.worker.once('exit', onExit);
      record.worker.kill('SIGTERM');
    });
    return snapshot(record);
  }

  return {
    start,
    stop,
    /** Sends a bounded command only to the exact still-active worker run. */
    monitorCommand(name, run, command) {
      const record = records.get(canonicalName(name));
      if (
        !record ||
        !record.monitor ||
        record.exited ||
        record.run !== run ||
        record.pending.size >= 32
      )
        return Promise.reject(new Error('MONITOR_UNAVAILABLE'));
      const id = randomUUID();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          record.pending.delete(id);
          reject(new Error('MONITOR_COMMAND_UNKNOWN'));
        }, 3000);
        record.pending.set(id, { resolve, reject, timer });
        try {
          record.worker.send({ type: 'monitor-command', id, command }, (error) => {
            if (!error) return;
            const pending = record.pending.get(id);
            if (!pending) return;
            record.pending.delete(id);
            clearTimeout(timer);
            reject(new Error('MONITOR_COMMAND_UNKNOWN'));
          });
        } catch {
          record.pending.delete(id);
          clearTimeout(timer);
          reject(new Error('MONITOR_COMMAND_UNKNOWN'));
        }
      });
    },
    /** Drops optional monitoring without interrupting the game session. */
    stopMonitoring(name, run) {
      const record = records.get(canonicalName(name));
      if (!record || record.exited || record.run !== run) return;
      record.monitor = false;
      try {
        record.worker.send({ type: 'monitor-stop' }, () => {});
      } catch {
        /* The worker remains independent. */
      }
    },
    /** Lists only credential-free worker status. */
    list: () => [...records.values()].map(snapshot),
    /** Prevents further starts and requests every worker to stop. */
    async stopAll() {
      shuttingDown = true;
      return Promise.all([...records.values()].map((record) => stop(record.name)));
    },
  };
}
