const maxPendingFrames = 64;
const maxPendingBytes = 1024 * 1024;
const maxQueuedBytes = 8 * 1024 * 1024;

/** Forwards a single rekeyed mirror stream to a monitor-only IPC channel. */
export function startReplayForwarder({ mirror, send, onUnavailable }) {
  if (
    !mirror ||
    typeof mirror.subscribe !== 'function' ||
    typeof send !== 'function' ||
    typeof onUnavailable !== 'function'
  )
    throw new Error('INVALID_REPLAY_FORWARDER');
  let sequence = 0;
  let pendingFrames = 0;
  let pendingBytes = 0;
  let active = true;
  let unsubscribe = () => {};
  /** Stops replay delivery and requires the caller to invalidate its monitor channel. */
  function fail() {
    if (!active) return;
    active = false;
    unsubscribe();
    try {
      onUnavailable();
    } catch {
      // Monitor failure never interrupts the game session.
    }
  }
  const queue = [];
  let queuedBytes = 0;
  /** Sends queued messages while the IPC window has room; the session keeps its own copy. */
  function pump() {
    while (active && queue.length > 0 && pendingFrames < maxPendingFrames) {
      const item = queue[0];
      if (pendingFrames > 0 && pendingBytes + item.size > maxPendingBytes) return;
      queue.shift();
      queuedBytes -= item.size;
      pendingFrames++;
      pendingBytes += item.size;
      try {
        send({ ...item.message, sequence: sequence++ }, (error) => {
          pendingFrames--;
          pendingBytes -= item.size;
          if (error) return fail();
          pump();
        });
      } catch {
        return fail();
      }
    }
  }
  /** Queues one message and fails closed only when the unsent backlog exceeds the replay bound. */
  function forward(message, size = 0) {
    if (!active) return;
    if (queuedBytes + size > maxQueuedBytes) return fail();
    queue.push({ message, size });
    queuedBytes += size;
    pump();
  }
  forward({ type: 'begin' });
  if (active) {
    try {
      const off = mirror.subscribe((event) => {
        if (event.type === 'unavailable') return fail();
        if (
          event.type !== 'frame' ||
          !(event.bytes instanceof Uint8Array) ||
          event.bytes.length === 0 ||
          event.bytes.length > 65538
        )
          return fail();
        forward(
          { type: 'frame', data: Buffer.from(event.bytes).toString('base64') },
          event.bytes.length,
        );
      });
      if (active) unsubscribe = off;
      else off();
    } catch {
      fail();
    }
  }
  return Object.freeze({
    /** Stops this forwarder without affecting the game transport. */
    close() {
      if (!active) return;
      active = false;
      unsubscribe();
    },
  });
}
