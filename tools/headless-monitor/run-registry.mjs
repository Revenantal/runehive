const maxActiveRuns = 8;

/** Keeps session resources bound to one immutable bot and run identity. */
export function createRunRegistry() {
  const active = new Map();
  const usedRuns = new Set();
  let closed = false;
  /** Rejects malformed identifiers before they can be used for route lookup. */
  function valid(id, run) {
    return (
      typeof id === 'string' &&
      /^[A-Za-z0-9_-]{1,64}$/.test(id) &&
      typeof run === 'string' &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(run)
    );
  }
  return {
    /** Registers one live run, rejecting duplicate bot IDs and capacity exhaustion. */
    attach(id, run, resource) {
      if (closed || !valid(id, run) || !resource || typeof resource !== 'object')
        throw new Error('INVALID_MONITOR_RUN');
      if (active.has(id)) throw new Error('MONITOR_BOT_ALREADY_ATTACHED');
      if (usedRuns.has(run)) throw new Error('MONITOR_RUN_REUSED');
      if (active.size >= maxActiveRuns || usedRuns.size >= 4096)
        throw new Error('MONITOR_RUN_LIMIT');
      usedRuns.add(run);
      const entry = { run, resource };
      active.set(id, entry);
      return {
        /** Checks this attachment is still the active generation. */
        current: () => !closed && active.get(id) === entry,
        /** Detaches only this generation, never a replacement run. */
        detach() {
          if (active.get(id) !== entry) return false;
          active.delete(id);
          return true;
        },
      };
    },
    /** Resolves only the exact currently active bot and generation. */
    resolve(id, run) {
      if (closed || !valid(id, run)) return null;
      const entry = active.get(id);
      return entry?.run === run ? entry.resource : null;
    },
    /** Invalidates all existing handles when the shared monitor shuts down. */
    close() {
      closed = true;
      active.clear();
    },
  };
}
