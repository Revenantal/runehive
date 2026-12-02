import net from 'node:net';
import { lstatSync } from 'node:fs';
import path from 'node:path';
import { createControlFrameDecoder, encodeControlFrame } from './control-framing.mjs';
import { parseControlRequest } from './control-requests.mjs';

/** Sends one validated request to a local endpoint and receives one bounded response. */
export function sendControlRequest(socketPath, request, { timeoutMs = 15000 } = {}) {
  const frame = encodeControlFrame(parseControlRequest(request));
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000)
    throw new Error('INVALID_CONTROL_TIMEOUT');
  try {
    const directory = path.dirname(socketPath);
    const uid = process.getuid();
    for (const entry of [directory, path.dirname(directory)]) {
      const info = lstatSync(entry);
      if (!info.isDirectory() || info.uid !== uid || (info.mode & 0o077) !== 0)
        throw new Error('UNSAFE_CONTROL_ENDPOINT');
    }
    const endpoint = lstatSync(socketPath);
    if (!endpoint.isSocket() || endpoint.uid !== uid || (endpoint.mode & 0o077) !== 0)
      throw new Error('UNSAFE_CONTROL_ENDPOINT');
  } catch {
    throw new Error('UNSAFE_CONTROL_ENDPOINT');
  }
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    const decoder = createControlFrameDecoder();
    let response;
    let received = false;
    let settled = false;
    /** Ends the connection without exposing transport or payload details. */
    function fail() {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error('CONTROL_REQUEST_FAILED'));
    }
    const deadline = setTimeout(fail, timeoutMs);
    deadline.unref();
    socket.on('error', fail);
    socket.on('connect', () => socket.write(frame));
    socket.on('data', (chunk) => {
      try {
        const frames = decoder.push(chunk);
        if (frames.length === 0) return;
        if (received || frames.length !== 1) return fail();
        received = true;
        [response] = frames;
      } catch {
        fail();
      }
    });
    socket.on('end', () => {
      if (settled) return;
      try {
        decoder.end();
        if (!received) return fail();
        settled = true;
        resolve(response);
      } catch {
        fail();
      }
    });
    socket.on('close', () => {
      clearTimeout(deadline);
      if (!settled) fail();
    });
  });
}
