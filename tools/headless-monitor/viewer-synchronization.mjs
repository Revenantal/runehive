/** Returns the exact scoped route prefix, or null for an invalid viewer path. */
export function viewerRunPrefix(pathname) {
  if (pathname === '/viewer') return '';
  if (typeof pathname !== 'string') return null;
  const match = pathname.match(
    /^(\/runs\/[A-Za-z0-9_-]{1,64}\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\/viewer$/,
  );
  return match?.[1] ?? null;
}

/** Tracks the end of replay delivery and a drained client input buffer. */
export function createViewerSynchronization({ quietPolls = 5 } = {}) {
  if (!Number.isSafeInteger(quietPolls) || quietPolls < 1) throw new Error('INVALID_SYNC_POLLS');
  let live = false;
  let quiet = 0;
  let status = 'synchronizing';
  let replayBytes = 0;
  let estimate = null;
  return Object.freeze({
    /** Counts replay bytes only before the ordered live marker. */
    frame(bytes) {
      if (!Number.isSafeInteger(bytes) || bytes < 1) throw new Error('INVALID_SYNC_FRAME');
      if (!live && status === 'synchronizing') replayBytes += bytes;
    },
    /** Records the ordered marker following initial replay delivery. */
    live() {
      if (status === 'synchronizing') live = true;
    },
    /** Waits for the logged-in client to drain its stream over consecutive polls. */
    poll(ingame, available) {
      if (status !== 'synchronizing') return status;
      if (!live || !ingame || !Number.isSafeInteger(available) || available < 0) {
        quiet = 0;
        return status;
      }
      if (replayBytes > 0) {
        const value = Math.max(0, Math.min(99, Math.floor((1 - available / replayBytes) * 100)));
        estimate = Math.max(estimate ?? 0, value);
      }
      quiet = available === 0 ? quiet + 1 : 0;
      if (quiet >= quietPolls) status = 'ready';
      return status;
    },
    /** Returns an approximate replay-byte percentage, or null before it can be estimated. */
    progress() {
      return status === 'ready' ? 100 : status === 'synchronizing' ? estimate : null;
    },
    /** Never reveal a viewer whose replay or connection failed. */
    fail() {
      status = 'unavailable';
    },
    /** Returns the current viewer synchronization state. */
    status() {
      return status;
    },
  });
}
