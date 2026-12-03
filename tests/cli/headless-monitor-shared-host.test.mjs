import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startSharedMonitor } from '../../tools/headless-monitor/shared-monitor.mjs';

const script = { name: 'idle.mjs', source: 'export async function run() {}' };

test('one listener routes replay and scripts to exactly the selected run', async (t) => {
  const host = await startSharedMonitor({ gameHost: '127.0.0.1', port: 0 });
  t.after(() => host.close());
  const aRun = randomUUID();
  const bRun = randomUUID();
  const a = await host.attach({
    id: 'test',
    run: aRun,
    label: 'Test',
    script,
    scriptChoices: ['idle.mjs'],
  });
  const b = await host.attach({
    id: 'adrian',
    run: bRun,
    label: 'Adrian',
    script,
    scriptChoices: ['idle.mjs'],
  });
  const aEvents = [];
  const bEvents = [];
  a.setScriptControl(async (...args) => aEvents.push(args));
  b.setScriptControl(async (...args) => bEvents.push(args));
  for (const attachment of [a, b]) {
    assert.equal(attachment.receiveReplay({ type: 'begin', sequence: 0 }), true);
    assert.equal(attachment.receiveReplay({ type: 'frame', sequence: 1, data: 'AQ==' }), true);
    assert.equal(attachment.connected(), true);
  }
  const aPath = `/runs/test/${aRun}`;
  const bPath = `/runs/adrian/${bRun}`;
  const post = (route) =>
    fetch(new URL(`${route}/script`, host.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start', script: 'idle.mjs' }),
    });
  const crossOrigin = await fetch(new URL(`${aPath}/script`, host.url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://untrusted.invalid' },
    body: JSON.stringify({ action: 'start', script: 'idle.mjs' }),
  });
  assert.equal(crossOrigin.status, 403);
  assert.equal((await post(aPath)).status, 200);
  assert.deepEqual(aEvents, [['start', 'idle.mjs']]);
  assert.deepEqual(bEvents, []);
  assert.equal((await fetch(new URL(`${bPath}/replay-info`, host.url))).status, 200);
  assert.equal((await fetch(new URL('/packets', host.url))).status, 404);
  await a.detach();
  assert.equal((await post(aPath)).status, 404);
  assert.equal((await post(bPath)).status, 200);
  assert.deepEqual(bEvents, [['start', 'idle.mjs']]);
});

test('passive equip requests reach only the selected run and only known passive names', async (t) => {
  const host = await startSharedMonitor({ gameHost: '127.0.0.1', port: 0 });
  t.after(() => host.close());
  const aRun = randomUUID();
  const bRun = randomUUID();
  const options = { script, scriptChoices: ['idle.mjs'], passiveChoices: ['chat/reply.mjs'] };
  const a = await host.attach({ id: 'test', run: aRun, label: 'Test', ...options });
  const b = await host.attach({ id: 'adrian', run: bRun, label: 'Adrian', ...options });
  const aCalls = [];
  const bCalls = [];
  a.setPassiveControl(async (...args) => aCalls.push(args));
  b.setPassiveControl(async (...args) => bCalls.push(args));
  const post = (route, body, headers = {}) =>
    fetch(new URL(`${route}/passives`, host.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const aPath = `/runs/test/${aRun}`;
  assert.equal((await post(aPath, { action: 'equip', name: 'chat/reply.mjs' })).status, 200);
  assert.equal((await post(aPath, { action: 'equip', name: 'chat/other.mjs' })).status, 400);
  assert.equal((await post(aPath, { action: 'start', name: 'chat/reply.mjs' })).status, 400);
  assert.equal(
    (
      await post(
        aPath,
        { action: 'equip', name: 'chat/reply.mjs' },
        { Origin: 'https://untrusted.invalid' },
      )
    ).status,
    403,
  );
  assert.deepEqual(aCalls, [['equip', 'chat/reply.mjs']]);
  assert.deepEqual(bCalls, []);
  a.setPassiveControl(null);
  assert.equal((await post(aPath, { action: 'equip', name: 'chat/reply.mjs' })).status, 503);
});
