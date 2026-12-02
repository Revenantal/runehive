const maxPendingFrames = 64;
const maxPendingBytes = 1024 * 1024;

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
  /** Queues one bounded message and fails closed when IPC is backpressured. */
  function forward(message, size = 0) {
    if (!active) return;
    if (pendingFrames >= maxPendingFrames || pendingBytes + size > maxPendingBytes) return fail();
    pendingFrames++;
    pendingBytes += size;
    let returned;
    try {
      returned = send({ ...message, sequence: sequence++ }, (error) => {
        pendingFrames--;
        pendingBytes -= size;
        if (error) fail();
      });
    } catch {
      return fail();
    }
    if (returned === false) fail();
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
