import { Buffer } from 'node:buffer';
import type { Duplex } from 'node:stream';
import type { LoginTransport } from './login-session.ts';

/** Buffers transport data during login and hands unread bytes to the session after login. */
export class SocketTransport implements LoginTransport {
  private readonly socket: Duplex;
  private buffer: Buffer = Buffer.alloc(0);
  private failure: string | null = null;
  private pending: (() => void) | null = null;
  private receiver: ((chunk: Uint8Array) => void) | null = null;
  private onFailure: ((reason: string) => void) | null = null;
  private reading = false;

  /** Attaches listeners before login bytes can arrive. */
  constructor(socket: Duplex) {
    this.socket = socket;
    socket.on('data', (chunk: Buffer) => {
      if (this.receiver) this.receiver(Uint8Array.from(chunk));
      else {
        if (this.buffer.length + chunk.length > 1048576) {
          this.fail('TRANSPORT_BUFFER_LIMIT');
          socket.destroy();
          return;
        }
        this.buffer = Buffer.concat([this.buffer, chunk]);
        this.pending?.();
      }
    });
    socket.once('error', () => this.fail('TRANSPORT_FAILURE'));
    socket.once('close', () => this.fail('TRANSPORT_CLOSED'));
    socket.once('end', () => this.fail('TRANSPORT_CLOSED'));
  }

  /** Rejects a pending read without retaining raw transport errors. */
  private fail(reason: string): void {
    if (this.failure === null) {
      this.failure = reason;
      this.onFailure?.(reason);
    }
    this.pending?.();
  }

  /** Reads exactly the requested bytes, preserving any following bytes for later. */
  async readExactly(count: number, signal: AbortSignal): Promise<Uint8Array> {
    if (!Number.isSafeInteger(count) || count < 0 || count > 65535)
      throw new RangeError('INVALID_READ_SIZE');
    if (this.reading || this.receiver) throw new Error('TRANSPORT_READ_CONFLICT');
    this.reading = true;
    try {
      if (this.failure !== null) throw new Error(this.failure);
      while (this.buffer.length < count) {
        if (signal.aborted) throw new Error('TRANSPORT_ABORTED');
        if (this.failure !== null) throw new Error(this.failure);
        await new Promise<void>((resolve) => {
          const wake = (): void => {
            signal.removeEventListener('abort', wake);
            this.pending = null;
            resolve();
          };
          this.pending = wake;
          signal.addEventListener('abort', wake, { once: true });
          if (this.buffer.length >= count || this.failure !== null || signal.aborted) wake();
        });
      }
      if (signal.aborted) throw new Error('TRANSPORT_ABORTED');
      const value = Uint8Array.from(this.buffer.subarray(0, count));
      this.buffer = this.buffer.subarray(count);
      return value;
    } finally {
      this.reading = false;
    }
  }

  /** Writes bytes with a cancellable completion; the caller owns the deadline. */
  async write(data: Uint8Array, signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw new Error('TRANSPORT_ABORTED');
    if (this.failure !== null || this.socket.destroyed) throw new Error('TRANSPORT_CLOSED');
    await new Promise<void>((resolve, reject) => {
      /** Completes once without exposing socket errors or retaining the abort listener. */
      function finish(error?: Error | null): void {
        signal.removeEventListener('abort', aborted);
        if (error) reject(new Error('TRANSPORT_FAILURE'));
        else resolve();
      }
      /** Rejects promptly if the caller cancels the write. */
      function aborted(): void {
        signal.removeEventListener('abort', aborted);
        reject(new Error('TRANSPORT_ABORTED'));
      }
      signal.addEventListener('abort', aborted, { once: true });
      this.socket.write(data, finish);
      if (signal.aborted) aborted();
    });
  }

  /** Hands buffered and future chunks to the session exactly once after login. */
  startStreaming(receiver: (chunk: Uint8Array) => void): void {
    if (this.reading || this.receiver) throw new Error('TRANSPORT_READ_CONFLICT');
    if (this.failure !== null) throw new Error(this.failure);
    this.receiver = receiver;
    const pending = this.buffer;
    this.buffer = Buffer.alloc(0);
    if (pending.length) receiver(Uint8Array.from(pending));
  }

  /** Registers a session failure listener without exposing raw socket errors. */
  watchFailure(listener: (reason: string) => void): void {
    if (this.onFailure) throw new Error('TRANSPORT_FAILURE_LISTENER_EXISTS');
    this.onFailure = listener;
    if (this.failure !== null) listener(this.failure);
  }

  /** Closes the underlying socket; this does not establish a game logout. */
  close(): void {
    this.socket.destroy();
  }
}
