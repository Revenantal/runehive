/** The player methods that send an action to the server and so must never overlap. */
export const actionMethods = Object.freeze([
  'say',
  'walkTo',
  'interact',
  'interactNpc',
  'talkTo',
  'devGive',
  'continueDialogue',
  'chooseDialogue',
  'pressMainButton',
  'setRunMode',
  'setBankMode',
  'interactContainer',
  'withdrawX',
  'interactInventory',
  'useInventoryOnInventory',
]);

/**
 * Orders the active script's actions and event handlers' actions so they never overlap on the
 * one session. A normal handler waits for the active script's in-flight action to finish; an
 * emergency handler aborts it first (its outcome then reports as unknown). While a handler
 * runs, the active script's next action waits.
 */
export function createActionGate({ settleMs = 5000 } = {}) {
  let activeInFlight = 0;
  let eventScriptRunning = false;
  let preempt = new AbortController();
  let waiters = [];
  const idleWaiters = [];

  /** Resolves once no handler is running, or rejects if the caller's signal aborts first. */
  function untilEventScriptDone(signal) {
    if (signal?.aborted) return Promise.reject(new Error('ACTION_CANCELLED'));
    if (!eventScriptRunning) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const abort = () => {
        waiters = waiters.filter((item) => item !== entry);
        reject(new Error('ACTION_CANCELLED'));
      };
      const entry = {
        resolve: () => {
          signal?.removeEventListener('abort', abort);
          resolve();
        },
      };
      waiters.push(entry);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }
  /** Wakes anyone waiting for the active script's actions to finish. */
  function activeSettled() {
    if (activeInFlight > 0) return;
    for (const resolve of idleWaiters.splice(0)) resolve();
  }
  /** Waits for active actions, refusing the handler if they do not settle in time. */
  function untilActiveIdle(signal) {
    if (signal?.aborted) return Promise.reject(new Error('ACTION_CANCELLED'));
    if (activeInFlight === 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const finish = (error) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        const index = idleWaiters.indexOf(settled);
        if (index !== -1) idleWaiters.splice(index, 1);
        if (error) reject(error);
        else resolve();
      };
      const settled = () => finish();
      const abort = () => finish(new Error('ACTION_CANCELLED'));
      const timer = setTimeout(() => finish(new Error('ACTION_SETTLE_TIMEOUT')), settleMs);
      idleWaiters.push(settled);
      signal?.addEventListener('abort', abort, { once: true });
      timer.unref?.();
    });
  }
  /** Returns a copy of `player` whose actions wait for handlers and yield to emergencies. */
  function wrapActive(player) {
    const wrapped = { ...player };
    for (const name of actionMethods) {
      const original = player[name];
      if (typeof original !== 'function') continue;
      wrapped[name] = async (...args) => {
        // `interact` may carry a completion policy after its signal. Preserve the argument
        // position so caller cancellation and emergency preemption still reach the host action.
        const signalIndex = args.findIndex((arg) => arg instanceof AbortSignal);
        const caller = signalIndex < 0 ? undefined : args[signalIndex];
        while (eventScriptRunning) await untilEventScriptDone(caller);
        if (caller?.aborted) throw new Error('ACTION_CANCELLED');
        const signal = AbortSignal.any([...(caller ? [caller] : []), preempt.signal]);
        const next = [...args];
        if (signalIndex < 0) next.push(signal);
        else next[signalIndex] = signal;
        activeInFlight++;
        try {
          return await original(...next);
        } finally {
          activeInFlight--;
          activeSettled();
        }
      };
    }
    return Object.freeze(wrapped);
  }
  /**
   * Runs one handler task with exclusive use of the session. An emergency aborts the active
   * script's in-flight action first; a normal handler waits for it.
   */
  async function runExclusive({ emergency, signal }, task) {
    if (eventScriptRunning) throw new Error('EVENT_SCRIPT_ALREADY_RUNNING');
    eventScriptRunning = true;
    try {
      if (emergency) {
        preempt.abort();
        preempt = new AbortController();
      }
      await untilActiveIdle(signal);
      if (signal?.aborted) throw new Error('ACTION_CANCELLED');
      return await task();
    } finally {
      eventScriptRunning = false;
      const release = waiters;
      waiters = [];
      for (const entry of release) entry.resolve();
    }
  }
  return Object.freeze({
    wrapActive,
    runExclusive,
    /** Whether a handler currently holds the session. */
    busy: () => eventScriptRunning,
  });
}
