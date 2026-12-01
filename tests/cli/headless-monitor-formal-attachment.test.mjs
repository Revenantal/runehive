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

test('viewers change scripts only through the fixed, same-origin, JSON endpoint', async () => {
  const attachment = await startFormalAttachment({
    sourceUrl: import.meta.url,
    gameHost: '127.0.0.1',
    port: 0,
    scriptChoices: ['idle.mjs', 'walk.mjs'],
  });
  const calls = [];
  const post = (body, headers = {}) =>
    fetch(new URL('/script', attachment.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  try {
    assert.equal((await post({ action: 'stop' })).status, 503, 'no session yet');
    attachment.setScriptControl(async (action, name) => {
      calls.push([action, name]);
      if (name === 'walk.mjs') throw new Error('boom');
    });
    assert.equal((await post({ action: 'start', script: 'idle.mjs' })).status, 200);
    assert.equal((await post({ action: 'stop' })).status, 200);
    assert.equal((await post({ action: 'start', script: 'walk.mjs' })).status, 500);
    for (const bad of [
      { action: 'start', script: '../run.mjs' },
      { action: 'start' },
      { action: 'pause' },
      'not json',
      [],
    ])
      assert.equal((await post(bad)).status, 400, JSON.stringify(bad));
    assert.equal((await post('x'.repeat(2000))).status, 413);
    assert.equal((await post({ action: 'stop' }, { Origin: 'http://evil.example' })).status, 403);
    const form = await fetch(new URL('/script', attachment.url), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: '{"action":"stop"}',
    });
    assert.equal(form.status, 403);
    assert.equal((await fetch(new URL('/script', attachment.url))).status, 405);
    assert.deepEqual(calls, [
      ['start', 'idle.mjs'],
      ['stop', undefined],
      ['start', 'walk.mjs'],
    ]);
    attachment.setScriptControl(null);
    assert.equal((await post({ action: 'stop' })).status, 503);
  } finally {
    await attachment.stop();
  }
});

test('dev grant endpoint is gated, validated and marks the run persistently', async () => {
  for (const enabled of [false, true]) {
    const attachment = await startFormalAttachment({
      sourceUrl: import.meta.url,
      gameHost: '127.0.0.1',
      port: 0,
      devGrantsEnabled: enabled,
    });
    const calls = [];
    const post = (body, origin) =>
      fetch(new URL('/dev-grant', attachment.url), {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) },
        body: JSON.stringify(body),
      });
    try {
      attachment.setGrantControl(async (item, count) => {
        calls.push([item, count]);
        attachment.markDevGrant();
        return { status: 'submitted' };
      });
      assert.equal(
        (await post({ item: 'bronze_axe', count: 1 }, 'http://evil.example')).status,
        403,
      );
      assert.equal((await post({ item: 'bronze_axe', count: 1 })).status, enabled ? 200 : 503);
      if (enabled) {
        assert.equal((await post({ item: 'axe\nother', count: 1 })).status, 400);
        assert.equal((await post({ item: 'axe', count: 0 })).status, 400);
        assert.deepEqual(calls, [['bronze_axe', 1]]);
        assert.equal(attachment.snapshot().characters[0].devGrantUsed, true);
      } else assert.equal(calls.length, 0);
    } finally {
      await attachment.stop();
    }
  }
});
