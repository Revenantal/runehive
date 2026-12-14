import { withScriptHelpers } from './script-helpers.mjs';

/** How long a script gets to react to its stop signal before the bot refuses to start another. */
const stopGraceMs = 10000;

/**
 * Runs at most one sample script at a time on the bot's single session.
 *
 * Stopping a script only aborts its signal; the session stays logged in and idle. A walk already
 * sent to the server may still complete, and the aborted action's outcome is reported as unknown.
 */
export function createScriptRunner({
  player,
  load,
  notify,
  signal,
  debug,
  onScriptStop,
  canStart = () => true,
  graceMs = stopGraceMs,
}) {
  let current = null;
  let stuck = false;
  // Requests are handled strictly one after another so a start and a stop cannot interleave.
  let queue = Promise.resolve();

  /** Records a script lifecycle event; `source` says who asked for it. */
  function record(name, script, source, level = 'info', details = {}) {
    notify('event', { type: 'script', source, name, details: { script, ...details }, level });
  }
  /** Aborts the running script and waits for it to settle. */
  async function halt(source) {
    if (!current) return;
    const running = current;
    running.requestedBy = source;
    running.controller.abort();
    let timer;
    const outcome = await Promise.race([
      running.done.then(() => 'settled'),
      new Promise((resolve) => {
        timer = setTimeout(resolve, graceMs, 'stuck');
      }),
    ]);
    clearTimeout(timer);
    if (outcome === 'stuck') {
      stuck = true;
      record('script-stop-timeout', running.name, 'bot', 'error');
      throw new Error('SCRIPT_DID_NOT_STOP');
    }
  }
  /** Stops any running script, loads the named one and starts it. */
  async function doStart(name, source) {
    if (stuck) throw new Error('SCRIPT_DID_NOT_STOP');
    if (!canStart()) throw new Error('ACTION_RECOVERY_REQUIRED');
    const previous = current?.name;
    await halt(source);
    // Halting an in-flight action may itself create an unknown durable outcome.
    if (!canStart()) throw new Error('ACTION_RECOVERY_REQUIRED');
    if (previous) record('script-stopped', previous, source, 'info', { reason: 'replaced' });
    const loaded = await load(name);
    if (!canStart()) throw new Error('ACTION_RECOVERY_REQUIRED');
    const controller = new AbortController();
    const forward = () => controller.abort();
    signal.addEventListener('abort', forward, { once: true });
    if (signal.aborted) controller.abort();
    const entry = { name, controller, requestedBy: null, done: null };
    current = entry;
    notify('setScript', { name, source: loaded.source });
    let debuggerSession;
    if (debug) {
      try {
        debuggerSession = await debug({
          url: loaded.url,
          source: loaded.source,
          onSnapshot: (snapshot) => {
            if (current === entry)
              notify('setDebug', {
                status: 'active',
                line: snapshot.line,
                variables: JSON.stringify(snapshot.locals, null, 2),
              });
          },
        });
        notify('setDebug', { status: 'active', line: null, variables: '' });
      } catch {
        notify('setDebug', { status: 'unavailable', line: null, variables: '' });
      }
    }
    record('script-started', name, source);
    entry.done = (async () => {
      try {
        if (!canStart()) throw new Error('ACTION_RECOVERY_REQUIRED');
        const result = !controller.signal.aborted
          ? await loaded.run(withScriptHelpers(player, controller.signal), controller.signal)
          : undefined;
        if (
          current === entry &&
          (!controller.signal.aborted || (result?.status === 'warning' && result?.message))
        ) {
          const message =
            typeof result?.message === 'string' ? result.message.slice(0, 200) : undefined;
          record('script-ended', name, 'bot', result?.status === 'warning' ? 'warning' : 'info', {
            reason: 'returned',
            ...(message ? { message } : {}),
          });
        }
      } catch (error) {
        // Only the known recovery gate is named; other errors stay opaque, never echoing text.
        const gated = error?.message === 'ACTION_RECOVERY_REQUIRED';
        if (!controller.signal.aborted)
          record(
            'script-failed',
            name,
            'bot',
            'error',
            gated ? { reason: 'action-recovery-required' } : {},
          );
      } finally {
        try {
          await onScriptStop?.();
        } catch {
          stuck = true;
          record('script-cleanup-failed', name, 'bot', 'error');
        }
        debuggerSession?.close();
        signal.removeEventListener('abort', forward);
        if (current === entry) {
          current = null;
          notify('setScript', null);
        }
      }
    })();
    return { done: entry.done };
  }
  /** Stops the running script, reporting whether there was one. */
  async function doStop(source) {
    const name = current?.name;
    if (!name) return false;
    await halt(source);
    record('script-stopped', name, source);
    return true;
  }
  /** Runs `task` after every earlier request has finished, whatever its outcome. */
  function serialize(task) {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }
  return Object.freeze({
    /**
     * Starts a script, first stopping the one running. Resolves once the new script is running
     * with `done`, a promise that settles when it ends.
     */
    start: (name, source = 'bot') => serialize(() => doStart(name, source)),
    /** Stops the running script, if any, leaving the bot logged in and idle. */
    stop: (source = 'bot') => serialize(() => doStop(source)),
    /** The running script's file name, or null. */
    running: () => current?.name ?? null,
  });
}
