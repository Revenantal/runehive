import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chmod, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { startControlServer } from '../../tools/bot-service/control-server.mjs';
import { sendControlRequest } from '../../tools/bot-service/control-client.mjs';
import {
  createControlFrameDecoder,
  encodeControlFrame,
} from '../../tools/bot-service/control-framing.mjs';

async function request(socketPath, payload) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    const decoder = createControlFrameDecoder();
    const messages = [];
    socket.on('connect', () => socket.write(encodeControlFrame(payload)));
    socket.on('data', (chunk) => messages.push(...decoder.push(chunk)));
    socket.on('end', () => resolve(messages));
    socket.on('error', reject);
  });
}

test('private control server accepts one request and refuses duplicate ownership', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-control-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const server = await startControlServer({
    stateDirectory: directory,
    handleRequest: (message) => ({ ok: true, command: message.command }),
  });
  t.after(() => server.close().catch(() => {}));
  assert.equal((await stat(path.dirname(server.socketPath))).mode & 0o777, 0o700);
  assert.equal((await stat(server.socketPath)).mode & 0o777, 0o600);
  assert.deepEqual(await request(server.socketPath, { version: 1, command: 'status' }), [
    { ok: true, command: 'status' },
  ]);
  assert.deepEqual(await sendControlRequest(server.socketPath, { version: 1, command: 'list' }), {
    ok: true,
    command: 'list',
  });
  await chmod(server.socketPath, 0o666);
  assert.throws(() => sendControlRequest(server.socketPath, { version: 1, command: 'status' }), {
    message: 'UNSAFE_CONTROL_ENDPOINT',
  });
  await chmod(server.socketPath, 0o600);
  await assert.rejects(startControlServer({ stateDirectory: directory, handleRequest() {} }), {
    message: 'CONTROL_OWNER_EXISTS',
  });
});

test('handler failures are sanitized and unsafe directories fail closed', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-control-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await chmod(directory, 0o755);
  await assert.rejects(startControlServer({ stateDirectory: directory, handleRequest() {} }), {
    message: 'UNSAFE_CONTROL_DIRECTORY',
  });
  await chmod(directory, 0o700);
  const server = await startControlServer({
    stateDirectory: directory,
    handleRequest() {
      throw new Error('private details');
    },
  });
  assert.deepEqual(await request(server.socketPath, { version: 1, command: 'list' }), [
    { ok: false, error: 'CONTROL_REQUEST_FAILED' },
  ]);
  await writeFile(path.join(path.dirname(server.socketPath), 'unknown'), 'keep');
  await server.close();
  assert.equal((await stat(path.join(directory, 'bot-service', 'unknown'))).isFile(), true);
});
