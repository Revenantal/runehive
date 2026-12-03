/** The player methods that send an action to the server and so must never overlap. */
export const actionMethods = Object.freeze([
  'say',
  'walkTo',
  'interact',
  'interactNpc',
  'continueDialogue',
  'chooseDialogue',
  'pressMainButton',
  'interactInventory',
]);

/**
 * Orders the active script's actions and passive handlers' actions so they never overlap on the
 * one session. A normal handler waits for the active script's in-flight action to finish; an
 * emergency handler aborts it first (its outcome then reports as unknown). While a handler
 * runs, the active script's next action waits.
 */
export function createActionGate({ settleMs = 5000 } = {}) {
  let activeInFlight = 0;
  let passiveRunning = false;
  let preempt = new AbortController();
  let waiters = [];
  const idleWaiters = [];

  /** Resolves once no handler is running, or rejects if the caller's signal aborts first. */
  function untilPassiveDone(signal) {
    if (!passiveRunning) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject };
      waiters.push(entry);
      signal?.addEventListener(
        'abort',
        () => {
          waiters = waiters.filter((item) => item !== entry);
          reject(new Error('ACTION_CANCELLED'));
        },
        { once: true },
      );
    });
  }
  /** Wakes anyone waiting for the active script's actions to finish. */
  function activeSettled() {
    if (activeInFlight > 0) return;
    for (const resolve of idleWaiters.splice(0)) resolve();
  }
  /** Waits (bounded) for the active script's in-flight actions to finish. */
  function untilActiveIdle() {
    if (activeInFlight === 0) return Promise.resolve();
    return new Promise((resolve) => {
      idleWaiters.push(resolve);
      setTimeout(resolve, settleMs).unref?.();
    });
  }
  /** Returns a copy of `player` whose actions wait for handlers and yield to emergencies. */
  function wrapActive(player) {
    const wrapped = { ...player };
    for (const name of actionMethods) {
      const original = player[name];
      if (typeof original !== 'function') continue;
      wrapped[name] = async (...args) => {
        const last = args.at(-1);
        const caller = last instanceof AbortSignal ? last : undefined;
        await untilPassiveDone(caller);
        const signal = AbortSignal.any([...(caller ? [caller] : []), preempt.signal]);
        const next = caller ? [...args.slice(0, -1), signal] : [...args, signal];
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
  async function runExclusive({ emergency }, task) {
    if (passiveRunning) throw new Error('PASSIVE_ALREADY_RUNNING');
    passiveRunning = true;
    try {
      if (emergency) {
        preempt.abort();
        preempt = new AbortController();
      }
      await untilActiveIdle();
      return await task();
    } finally {
      passiveRunning = false;
      const release = waiters;
      waiters = [];
      for (const entry of release) entry.resolve();
    }
  }
  return Object.freeze({
    wrapActive,
    runExclusive,
    /** Whether a handler currently holds the session. */
    busy: () => passiveRunning,
  });
}
