import { test } from 'node:test';
import assert from 'node:assert/strict';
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
  let rendererStarted = 0;
  let rendererStopped = 0;
  const attachment = await startFormalAttachment({
    sourceUrl: import.meta.url,
    gameHost: '127.0.0.1',
    port: 0,
    startRenderer: async ({ mirror }) => {
      rendererStarted++;
      assert.equal(mirror.status(), 'recording');
      return {
        stop: async () => {
          rendererStopped++;
        },
      };
    },
  });
  const base = fakeTransport();
  const seed = new Uint8Array(8).fill(1);
  try {
    assert.equal(rendererStarted, 0);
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
    assert.equal(rendererStarted, 1);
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
  assert.equal(rendererStopped, 1);
  assert.equal(base.closeCount, 1);
});
