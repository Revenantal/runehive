import { TextDecoder } from 'node:util';

const MAX_FRAME_BYTES = 16 * 1024;

/** Encodes a bounded JSON control frame without including its content in errors. */
export function encodeControlFrame(value) {
  let encoded;
  try {
    encoded = JSON.stringify(value);
  } catch {
    throw new Error('INVALID_CONTROL_FRAME');
  }
  if (typeof encoded !== 'string') throw new Error('INVALID_CONTROL_FRAME');
  const bytes = Buffer.from(`${encoded}\n`, 'utf8');
  if (bytes.length - 1 > MAX_FRAME_BYTES) throw new Error('CONTROL_FRAME_TOO_LARGE');
  return bytes;
}

/** Decodes newline-delimited control frames and permanently fails on malformed input. */
export function createControlFrameDecoder() {
  let pending = Buffer.alloc(0);
  let failed = false;
  const decoder = new TextDecoder('utf-8', { fatal: true });

  /** Discards buffered data and prevents a damaged stream from being reused. */
  function fail(code) {
    failed = true;
    pending = Buffer.alloc(0);
    throw new Error(code);
  }

  return {
    /** Consumes a byte chunk and returns complete JSON values in arrival order. */
    push(chunk) {
      if (failed) throw new Error('CONTROL_STREAM_FAILED');
      if (!Buffer.isBuffer(chunk) && !(chunk instanceof Uint8Array))
        return fail('INVALID_CONTROL_CHUNK');
      const frames = [];
      let start = 0;
      const bytes = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      while (start < bytes.length) {
        const end = bytes.indexOf(10, start);
        const part = bytes.subarray(start, end === -1 ? bytes.length : end);
        if (pending.length + part.length > MAX_FRAME_BYTES) return fail('CONTROL_FRAME_TOO_LARGE');
        pending = Buffer.concat([pending, part]);
        if (end === -1) break;
        try {
          frames.push(JSON.parse(decoder.decode(pending)));
        } catch {
          return fail('INVALID_CONTROL_FRAME');
        }
        pending = Buffer.alloc(0);
        start = end + 1;
      }
      return frames;
    },
    /** Rejects an incomplete final frame when the peer closes its stream. */
    end() {
      if (failed) throw new Error('CONTROL_STREAM_FAILED');
      if (pending.length !== 0) return fail('INCOMPLETE_CONTROL_FRAME');
    },
  };
}
