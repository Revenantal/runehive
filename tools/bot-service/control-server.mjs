import net from 'node:net';
import { chmod, lstat, mkdir, rmdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { createControlFrameDecoder, encodeControlFrame } from './control-framing.mjs';
import { parseControlRequest } from './control-requests.mjs';

/** Checks the operator-owned directory before placing a private endpoint inside it. */
async function checkPrivateDirectory(directory) {
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0)
    throw new Error('UNSAFE_CONTROL_DIRECTORY');
  if (typeof process.getuid !== 'function' || stat.uid !== process.getuid())
    throw new Error('UNSAFE_CONTROL_DIRECTORY');
}

/** Starts one same-user Unix control listener, refusing existing or stale ownership. */
export async function startControlServer({ stateDirectory, handleRequest, onResponseFlushed }) {
  if (typeof handleRequest !== 'function') throw new Error('INVALID_CONTROL_HANDLER');
  await checkPrivateDirectory(stateDirectory);
  const directory = path.join(stateDirectory, 'bot-service');
  const socketPath = path.join(directory, 'control.sock');
  if (Buffer.byteLength(socketPath) > 100) throw new Error('CONTROL_PATH_TOO_LONG');
  try {
    await mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('CONTROL_OWNER_EXISTS', { cause: error });
    throw new Error('CONTROL_START_FAILED', { cause: error });
  }
  const owner = await lstat(directory);
  const connections = new Set();
  const server = net.createServer((socket) => {
    connections.add(socket);
    const deadline = setTimeout(() => socket.destroy(), 15000);
    deadline.unref();
    socket.once('close', () => {
      clearTimeout(deadline);
      connections.delete(socket);
    });
    socket.on('error', () => socket.destroy());
    const decoder = createControlFrameDecoder();
    let received = false;
    socket.on('data', (chunk) => {
      if (received) return socket.destroy();
      let request;
      try {
        const frames = decoder.push(chunk);
        if (frames.length === 0) return;
        if (frames.length !== 1) return socket.destroy();
        decoder.end();
        request = parseControlRequest(frames[0]);
      } catch {
        return socket.destroy();
      }
      received = true;
      socket.pause();
      Promise.resolve()
        .then(() => handleRequest(request))
        .then((response) =>
          socket.end(encodeControlFrame(response), () => {
            try {
              onResponseFlushed?.(request);
            } catch {
              // The control response is already complete.
            }
          }),
        )
        .catch(() =>
          socket.end(encodeControlFrame({ ok: false, error: 'CONTROL_REQUEST_FAILED' })),
        );
    });
  });
  server.maxConnections = 16;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });
    await chmod(socketPath, 0o600);
  } catch {
    server.close();
    try {
      await unlink(socketPath);
    } catch {
      // Nothing was bound at the endpoint.
    }
    await rmdir(directory).catch(() => {});
    throw new Error('CONTROL_START_FAILED');
  }
  server.on('error', () => {});
  const endpoint = await lstat(socketPath);
  return {
    socketPath,
    /** Closes active peers and removes only the endpoint this server created. */
    async close() {
      for (const connection of connections) connection.destroy();
      await new Promise((resolve) => server.close(resolve));
      const currentOwner = await lstat(directory).catch(() => null);
      const currentEndpoint = await lstat(socketPath).catch(() => null);
      if (!currentOwner || currentOwner.dev !== owner.dev || currentOwner.ino !== owner.ino) return;
      if (
        currentEndpoint &&
        currentEndpoint.dev === endpoint.dev &&
        currentEndpoint.ino === endpoint.ino
      )
        await unlink(socketPath);
      await rmdir(directory).catch(() => {});
    },
  };
}
