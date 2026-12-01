/**
 * Builds an isolated browser-compatible socket for the renderer, not the game server.
 * It synthesizes a zero-seed login and delivers only independently rekeyed inbound
 * frames. No network socket is opened. Post-login client writes are discarded unless the
 * owner supplies `onSend`, which receives them in order (the viewer control channel).
 */
export function createMirrorSocket(options = {}) {
  const maximumBytes = options.maximumBytes ?? 8 * 1024 * 1024;
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1 || maximumBytes > 32 * 1024 * 1024)
    throw new Error('INVALID_MIRROR_LIMIT');
  let socket = null;
  let queue = [];
  let queuedBytes = 0;
  let stopped = false;
  /** Closes the viewer and discards any incomplete buffered replay. */
  function stop() {
    stopped = true;
    queue = [];
    queuedBytes = 0;
    socket?.close();
  }
  /** Delivers a binary message only to this in-memory socket. */
  function message(bytes) {
    if (!socket || socket.readyState !== MirrorSocket.OPEN) return;
    const event = new MessageEvent('message', { data: Uint8Array.from(bytes).buffer });
    socket.dispatchEvent(event);
    socket.onmessage?.(event);
  }
  /** Minimal browser WebSocket facade backed only by the mirror feed. */
  class MirrorSocket extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    readyState = MirrorSocket.CONNECTING;
    bufferedAmount = 0;
    binaryType = 'arraybuffer';
    protocol = 'binary';
    extensions = '';
    onopen = null;
    onmessage = null;
    onerror = null;
    onclose = null;
    url;
    stage = 0;
    /** Opens one local viewer socket without establishing a network connection. */
    constructor(url, protocol) {
      super();
      if (stopped || socket || protocol !== 'binary') throw new Error('MIRROR_SOCKET_UNAVAILABLE');
      this.url = String(url);
      socket = this;
      queueMicrotask(() => {
        if (stopped || this.readyState !== MirrorSocket.CONNECTING) return;
        this.readyState = MirrorSocket.OPEN;
        const event = new Event('open');
        this.dispatchEvent(event);
        this.onopen?.(event);
      });
    }
    /** Consumes only the synthetic handshake; all subsequent writes are dropped. */
    send(input) {
      if (this.readyState !== MirrorSocket.OPEN) throw new Error('MIRROR_SOCKET_CLOSED');
      if (!(input instanceof Uint8Array)) {
        stop();
        return;
      }
      if (this.stage === 0) {
        if (input.length !== 2 || input[0] !== 14) {
          stop();
          return;
        }
        this.stage = 1;
        queueMicrotask(() => message(new Uint8Array(17)));
      } else if (this.stage >= 2) {
        options.onSend?.(Uint8Array.from(input));
      } else if (this.stage === 1) {
        if (input.length < 2 || (input[0] !== 16 && input[0] !== 18)) {
          stop();
          return;
        }
        this.stage = 2;
        queueMicrotask(() => {
          if (this.readyState !== MirrorSocket.OPEN) return;
          message(Uint8Array.of(2, 0, 0));
          for (const bytes of queue) message(bytes);
          queue = [];
          queuedBytes = 0;
          this.stage = 3;
        });
      }
    }
    /** Closes locally without sending bytes or affecting the actual game session. */
    close() {
      if (this.readyState === MirrorSocket.CLOSED) return;
      this.readyState = MirrorSocket.CLOSED;
      stopped = true;
      queue = [];
      queuedBytes = 0;
      const event = new Event('close');
      this.dispatchEvent(event);
      this.onclose?.(event);
    }
  }
  return Object.freeze({
    WebSocket: MirrorSocket,
    /** Feeds one rekeyed server frame, or fails closed on a replay overflow. */
    push(bytes) {
      if (stopped) return false;
      if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
        stop();
        return false;
      }
      if (socket?.stage === 3 && socket.readyState === MirrorSocket.OPEN) {
        message(bytes);
        return true;
      }
      if (queuedBytes + bytes.length > maximumBytes || queue.length >= 65536) {
        stop();
        return false;
      }
      queue.push(Uint8Array.from(bytes));
      queuedBytes += bytes.length;
      return true;
    },
    stop,
  });
}
