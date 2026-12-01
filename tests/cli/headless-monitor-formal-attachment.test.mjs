import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { openHostSession } from '../../packages/headless-client/src/index.ts';
import { startFormalAttachment } from '../../tools/headless-monitor/formal-attachment.mjs';

/** Provides a synthetic login stream with no network or game server. */
function fakeTransport() {
  let read = 0;
  let closeCount = 0;
  return {
    async readExactly() {
      return [new Uint8Array(9), new Uint8Array(8).fill(2), Uint8Array.of(2), new Uint8Array(2)][
        read++
      ];
    },
    async write() {},
    watchFailure() {},
    startStreaming() {},
    close() {
      closeCount++;
    },
    get closeCount() {
      return closeCount;
    },
  };
}

test('formal attachment mirrors one ordinary session without owning its transport', async () => {
  const attachment = await startFormalAttachment({
    sourceUrl: import.meta.url,
    gameHost: '127.0.0.1',
    port: 0,
  });
  const base = fakeTransport();
  const seed = new Uint8Array(8).fill(1);
  try {
    const transport = attachment.wrapTransport(base, seed);
    const result = await openHostSession(
      transport,
      {
        account: 'fixture',
        password: 'synthetic',
        deviceId: 1,
        checksums: new Uint8Array(40),
        clientSeed: seed,
      },
      new AbortController().signal,
    );
    assert.equal(result.status, 'accepted');
    attachment.connected();
    attachment.setPosition({ status: 'known', tile: { x: 1, z: 2, level: 0 } });
    await Promise.resolve();
    assert.equal(attachment.snapshot().characters[0].renderer, 'available');
    assert.equal(attachment.snapshot().characters[0].session, 'active');
    assert.equal(attachment.snapshot().characters[0].position.status, 'known');
    assert.match(await (await fetch(attachment.url)).text(), /Character Monitor/);
    attachment.setSession('closed');
    assert.equal(attachment.snapshot().characters[0].position.status, 'stale');
    await attachment.stop();
    assert.equal(base.closeCount, 0);
    result.session.close();
  } finally {
    await attachment.stop();
  }
  assert.equal(base.closeCount, 1);
});

test('browser viewer serves resources while leaving the bot transport alone', async () => {
  const attachment = await startFormalAttachment({
    sourceUrl: import.meta.url,
    gameHost: '127.0.0.1',
    port: 0,
  });
  const base = fakeTransport();
  try {
    assert.equal((await fetch(new URL('/viewer', attachment.url))).status, 404);
    const wrapped = attachment.wrapTransport(base, new Uint8Array(8).fill(1));
    const page = await fetch(new URL('/viewer', attachment.url));
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<canvas/);
    assert.equal((await fetch(new URL('/unapproved', attachment.url))).status, 404);
    // Unknown upgrade paths are closed, and control refuses other origins.
    for (const [path, protocol, headers] of [
      ['/elsewhere', 'binary', {}],
      ['/control', 'runehive-control', { origin: 'http://evil.example' }],
    ]) {
      const socket = new WebSocket(`ws://${new URL(attachment.url).host}${path}`, protocol, {
        headers,
      });
      await new Promise((resolve) => {
        socket.on('error', () => {});
        socket.on('close', resolve);
      });
    }
    assert.equal(base.closeCount, 0);
    wrapped.close();
  } finally {
    await attachment.stop();
  }
});
