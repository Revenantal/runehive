const maxBytes = 8 * 1024 * 1024;
const maxFrames = 65536;

/** Retains a complete bounded rekeyed replay received from one worker run. */
export function createRemoteReplay({ now = Date.now } = {}) {
  if (typeof now !== 'function') throw new Error('INVALID_REPLAY_CLOCK');
  let state = 'waiting';
  let sequence = 0;
  let bytes = 0;
  let frames = [];
  let times = [];
  const subscribers = new Set();
  /** Drops incomplete history and tells all viewers that replay is unavailable. */
  function invalidate() {
    if (state === 'unavailable') return;
    state = 'unavailable';
    frames = [];
    times = [];
    bytes = 0;
    for (const subscriber of subscribers) {
      try {
        subscriber({ type: 'unavailable' });
      } catch {
        subscribers.delete(subscriber);
      }
    }
  }
  return {
    /** Applies the next ordered replay message, failing closed on gaps or malformed data. */
    receive(message) {
      if (state === 'unavailable') return false;
      if (!message || typeof message !== 'object' || message.sequence !== sequence) {
        invalidate();
        return false;
      }
      sequence++;
      if (message.type === 'begin' && state === 'waiting') {
        state = 'recording';
        return true;
      }
      if (message.type === 'unavailable') {
        invalidate();
        return false;
      }
      if (message.type !== 'frame' || state !== 'recording' || typeof message.data !== 'string') {
        invalidate();
        return false;
      }
      if (
        message.data.length === 0 ||
        message.data.length > Math.ceil(65538 / 3) * 4 ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(message.data)
      ) {
        invalidate();
        return false;
      }
      const frame = Buffer.from(message.data, 'base64');
      const time = now();
      if (
        frame.toString('base64') !== message.data ||
        frame.length > 65538 ||
        !Number.isSafeInteger(time) ||
        time < 0 ||
        bytes + frame.length > maxBytes ||
        frames.length >= maxFrames
      ) {
        invalidate();
        return false;
      }
      bytes += frame.length;
      frames.push(frame);
      times.push(Math.max(times.at(-1) ?? 0, time));
      for (const subscriber of subscribers) {
        try {
          subscriber({ type: 'frame', bytes: Uint8Array.from(frame) });
        } catch {
          subscribers.delete(subscriber);
        }
      }
      return true;
    },
    /** Marks the entire stream unavailable on worker or IPC disconnect. */
    invalidate,
    /** Returns whether the complete replay is still being recorded. */
    status: () => state,
    /** Describes the retained replay without exposing its content. */
    range() {
      if (state !== 'recording' || frames.length === 0) return null;
      return {
        start: times[0],
        end: times.at(-1),
        packets: frames.length,
        bytes,
        maxPackets: maxFrames,
        maxBytes,
      };
    },
    /** Returns an immutable copy of the retained prefix at the requested timestamp. */
    snapshot(at) {
      if (
        !Number.isSafeInteger(at) ||
        state !== 'recording' ||
        !times.length ||
        at < times[0] ||
        at > times.at(-1)
      )
        return null;
      return frames.filter((_, index) => times[index] <= at).map((frame) => Uint8Array.from(frame));
    },
    /** Sends replay followed by ordered live frames to a trusted viewer. */
    subscribe(subscriber) {
      if (typeof subscriber !== 'function') throw new Error('INVALID_REPLAY_SUBSCRIBER');
      if (state === 'unavailable') {
        subscriber({ type: 'unavailable' });
        return () => {};
      }
      subscribers.add(subscriber);
      try {
        for (const frame of frames) subscriber({ type: 'frame', bytes: Uint8Array.from(frame) });
      } catch (error) {
        subscribers.delete(subscriber);
        throw error;
      }
      return () => subscribers.delete(subscriber);
    },
  };
}
