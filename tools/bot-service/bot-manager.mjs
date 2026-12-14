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
      ([key]) =>
        !/password|secret|credential|token|key/i.test(key) &&
        key !== 'RUNEHIVE_DEV_ACCOUNT' &&
        key !== 'RUNEHIVE_DEV_GRANT_EXPECTED_ITEMS',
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
  recoveryTimeoutMs = 90000,
  monitorEnabled = false,
  debugEnabled = false,
  grant = null,
  devAccount = null,
  onMonitorMessage = () => {},
  onWorkerExit = () => {},
  recoveryStore = null,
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
    if (!['bot-start', 'bot-recover'].includes(request.command))
      throw new Error('INVALID_CONTROL_REQUEST');
    const recovery = request.command === 'bot-recover';
    if (recovery && !monitor) throw new Error('RECOVERY_MONITOR_REQUIRED');
    if (shuttingDown) throw new Error('SERVICE_STOPPING');
    const key = canonicalName(request.name);
    const prior = records.get(key);
    if (prior && !prior.exited) throw new Error('BOT_ALREADY_ACTIVE');
    // A new worker cannot inherit the prior session's unresolved action gate. Do not silently
    // start gameplay after a connected worker lost its session without confirmed logout.
    if (!recovery && prior?.connected && prior.logout !== 'closed')
      throw new Error('RECOVERY_REQUIRED');
    const marker = recoveryStore?.read(key);
    if (recovery && !marker) throw new Error('RECOVERY_NOT_FOUND');
    if (!recovery && marker) throw new Error('RECOVERY_REQUIRED');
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
    if (!recovery) recoveryStore?.reserve(key, run);
    const worker = launch();
    const record = {
      name: request.name,
      run,
      state: 'starting',
      logout: 'unknown',
      exited: false,
      connected: false,
      acted: false,
      recovery,
      stopRequested: false,
      monitor,
      worker,
    };
    records.set(key, record);
    // Bound total recovery lifetime even if login or scene preparation fails to settle.
    let recoveryKill;
    const recoveryTimer = recovery
      ? setTimeout(() => {
          worker.kill('SIGTERM');
          recoveryKill = setTimeout(() => worker.kill('SIGKILL'), stopTimeoutMs);
          recoveryKill.unref?.();
        }, recoveryTimeoutMs)
      : null;
    recoveryTimer?.unref?.();
    record.pending = new Map();
    record.grants = new Map();
    record.grantActions = new Set();
    worker.on('message', (message) => {
      if (record.exited || !message || typeof message !== 'object') return;
      if (message.type === 'dev-grant-cancel') {
        record.grants.get(message.requestId)?.abort();
      } else if (
        message.type === 'dev-grant' &&
        typeof message.requestId === 'string' &&
        /^[a-f0-9-]{36}$/.test(message.requestId)
      ) {
        const id = message.requestId;
        let allowed = false;
        try {
          const marker = recoveryStore?.read(key);
          allowed = Boolean(
            grant &&
            record.monitor &&
            !record.recovery &&
            !record.stopRequested &&
            !shuttingDown &&
            record.state === 'running' &&
            record.grants.size === 0 &&
            canonicalName(record.name) !== (devAccount ? canonicalName(devAccount) : '') &&
            /^[A-Za-z0-9_]{1,12}$/.test(record.name) &&
            typeof message.item === 'string' &&
            /^[a-z0-9_]{1,80}$/.test(message.item) &&
            Number.isSafeInteger(message.count) &&
            message.count >= 1 &&
            message.count <= 2147483647 &&
            !record.grantActions.has(message.actionId) &&
            marker?.run === record.run &&
            marker.pending.some(
              (action) => action.id === message.actionId && action.category === 'debug-grant',
            ),
          );
        } catch {
          /* A missing durable marker must prevent submission. */
        }
        if (!allowed) {
          try {
            worker.send(
              {
                type: 'dev-grant-response',
                requestId: id,
                result: { status: 'unknown', stage: 'before-command' },
              },
              () => {},
            );
          } catch {
            /* Worker lost. */
          }
        } else {
          const controller = new AbortController();
          record.grantActions.add(message.actionId);
          record.grants.set(id, controller);
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
          void Promise.resolve()
            .then(() =>
              grant({ target: record.name, item: message.item, count: message.count, signal }),
            )
            .catch(() => ({ status: 'unknown', stage: 'before-command' }))
            .then((result) => {
              record.grants.delete(id);
              if (!record.exited) {
                try {
                  worker.send({ type: 'dev-grant-response', requestId: id, result }, () => {});
                } catch {
                  /* Worker lost. */
                }
              }
            });
        }
      }
      if (
        ['recovery-walk', 'recovery-chat', 'recovery-interaction'].includes(message.type) &&
        typeof message.requestId === 'string' &&
        /^[a-f0-9-]{36}$/.test(message.requestId)
      ) {
        let ok = false;
        let settled = false;
        try {
          if (record.recovery || !recoveryStore) throw new Error('RECOVERY_UNAVAILABLE');
          if (message.operation === 'begin' && record.state === 'running') {
            if (message.type === 'recovery-walk')
              recoveryStore.beginWalk(key, record.run, message.actionId, message.target);
            else if (message.type === 'recovery-interaction')
              recoveryStore.beginInteraction(key, record.run, message.actionId, message.category);
            else recoveryStore.beginChat(key, record.run, message.actionId);
            ok = true;
            settled = true;
          } else if (message.operation === 'interrupt' && message.type === 'recovery-walk') {
            settled = recoveryStore.interruptWalk(key, record.run, message.actionId);
            ok = true;
          } else if (message.operation === 'finish') {
            settled =
              message.type === 'recovery-walk'
                ? recoveryStore.finishWalk(key, record.run, message.actionId, message.outcome)
                : message.type === 'recovery-interaction'
                  ? recoveryStore.finishInteraction(
                      key,
                      record.run,
                      message.actionId,
                      message.outcome,
                    )
                  : recoveryStore.finishChat(key, record.run, message.actionId, message.outcome);
            ok = true;
          }
        } catch {
          record.acted = true;
        }
        try {
          worker.send(
            { type: `${message.type}-response`, requestId: message.requestId, ok, settled },
            () => {},
          );
        } catch {
          record.acted = true;
        }
      }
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
      if (message.type === 'recovery-position' && record.recovery && record.connected) {
        try {
          recoveryStore?.observePosition(key, record.run, message.tile);
        } catch {
          /* Failure retains the unresolved action marker. */
        }
      }
      if (message.type === 'action-attempted') record.acted = true;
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
      for (const controller of record.grants.values()) controller.abort();
      record.grants.clear();
      clearTimeout(recoveryTimer);
      clearTimeout(recoveryKill);
      if (record.state !== 'failed') record.state = 'stopped';
      // A confirmed logout does not establish an untracked or still-pending action's outcome.
      // The store refuses clearing any pending tracked action.
      if (!record.recovery && record.connected && record.logout === 'closed' && !record.acted) {
        try {
          recoveryStore?.clear(key, record.run);
        } catch {
          /* Preserve the barrier on failure. */
        }
      }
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
      try {
        onWorkerExit(snapshot(record), {
          connected: record.connected,
          stopping: record.stopRequested || shuttingDown,
          recovery: record.recovery,
        });
      } catch {
        /* Recovery supervision must not change worker cleanup. */
      }
    });
    try {
      worker.send(
        {
          type: 'start',
          request,
          monitor,
          debug: recovery ? false : debug,
          recovery,
          dev: Boolean(monitor && !recovery && grant),
        },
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
    record.stopRequested = true;
    for (const controller of record.grants.values()) controller.abort();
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
    /** Returns the validated local marker without credentials. */
    recoveryEvidence(name) {
      const marker = recoveryStore?.read(canonicalName(name));
      if (!marker) throw new Error('RECOVERY_NOT_FOUND');
      return marker;
    },
    /** Archives a human acknowledgement; this never claims the old action succeeded. */
    acknowledge(name) {
      const key = canonicalName(name);
      const record = records.get(key);
      if (record && !record.exited) throw new Error('BOT_ALREADY_ACTIVE');
      const marker = recoveryStore?.read(key);
      if (!marker) throw new Error('RECOVERY_NOT_FOUND');
      recoveryStore.acknowledge(key, marker.run);
      records.delete(key);
      return { name: key, run: marker.run, state: 'acknowledged', logout: 'unknown' };
    },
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
    /** Lists credential-free workers and durable unresolved sessions. */
    list() {
      const visible = [...records.entries()].map(([key, record]) => {
        const view = snapshot(record);
        if (record.exited && recoveryStore?.read(key))
          return { ...view, state: 'recovery-required', logout: 'unknown' };
        return view;
      });
      for (const marker of recoveryStore?.list() ?? []) {
        if (!records.has(marker.name))
          visible.push({
            name: marker.name,
            run: marker.run,
            state: 'recovery-required',
            logout: 'unknown',
          });
      }
      return visible;
    },
    /** Prevents further starts and requests every worker to stop. */
    async stopAll() {
      shuttingDown = true;
      return Promise.all([...records.values()].map((record) => stop(record.name)));
    },
  };
}
