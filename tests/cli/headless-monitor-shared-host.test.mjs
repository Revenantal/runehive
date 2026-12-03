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

test('eventScript equip requests reach only the selected run and only known eventScript names', async (t) => {
  const host = await startSharedMonitor({ gameHost: '127.0.0.1', port: 0 });
  t.after(() => host.close());
  const aRun = randomUUID();
  const bRun = randomUUID();
  const options = { script, scriptChoices: ['idle.mjs'], eventScriptChoices: ['chat/reply.mjs'] };
  const a = await host.attach({ id: 'test', run: aRun, label: 'Test', ...options });
  const b = await host.attach({ id: 'adrian', run: bRun, label: 'Adrian', ...options });
  const aCalls = [];
  const bCalls = [];
  a.setEventScriptControl(async (...args) => aCalls.push(args));
  b.setEventScriptControl(async (...args) => bCalls.push(args));
  const post = (route, body, headers = {}) =>
    fetch(new URL(`${route}/event-scripts`, host.url), {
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
  a.setEventScriptControl(null);
  assert.equal((await post(aPath, { action: 'equip', name: 'chat/reply.mjs' })).status, 503);
});

test('eventScript source is served read-only, only for catalogued names of that run', async (t) => {
  const host = await startSharedMonitor({ gameHost: '127.0.0.1', port: 0 });
  t.after(() => host.close());
  const run = randomUUID();
  await host.attach({
    id: 'test',
    run,
    label: 'Test',
    script,
    scriptChoices: ['idle.mjs'],
    eventScriptChoices: ['chat/reply.mjs'],
    eventScriptSources: { 'chat/reply.mjs': '// code' },
  });
  const get = (name, init) =>
    fetch(
      new URL(`/runs/test/${run}/event-script-source?name=${encodeURIComponent(name)}`, host.url),
      init,
    );
  const found = await get('chat/reply.mjs');
  assert.equal(found.status, 200);
  assert.deepEqual(await found.json(), { source: '// code' });
  assert.equal((await get('chat/other.mjs')).status, 404);
  assert.equal((await get('__proto__')).status, 404);
  assert.equal((await get('chat/reply.mjs', { method: 'POST' })).status, 404);
});

test('dev grants reach only the selected run, need the host flag, and never take a target', async (t) => {
  const host = await startSharedMonitor({ gameHost: '127.0.0.1', port: 0 });
  t.after(() => host.close());
  const aRun = randomUUID();
  const bRun = randomUUID();
  const a = await host.attach({
    id: 'test',
    run: aRun,
    label: 'Test',
    script,
    devGrantsEnabled: true,
  });
  const b = await host.attach({ id: 'adrian', run: bRun, label: 'Adrian', script });
  const calls = [];
  a.setGrantControl(async (item, count) => {
    calls.push([item, count]);
    return { status: 'submitted' };
  });
  b.setGrantControl(async () => ({ status: 'submitted' }));
  const post = (run, body, headers = {}) =>
    fetch(new URL(`/runs/${run.id}/${run.key}/dev-grant`, host.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const first = { id: 'test', key: aRun };
  const second = { id: 'adrian', key: bRun };
  const ok = await post(first, { item: 'logs', count: 2 });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { status: 'submitted' });
  assert.deepEqual(calls, [['logs', 2]]);
  assert.equal(
    (await post(second, { item: 'logs', count: 2 })).status,
    503,
    'not enabled for that run',
  );
  assert.equal((await post(first, { item: 'Bad Item', count: 2 })).status, 400);
  assert.equal((await post(first, { item: 'logs', count: 0 })).status, 400);
  assert.equal((await post(first, { item: 'logs', count: 1, target: 'someone' })).status, 200);
  assert.equal(
    (await post(first, { item: 'logs', count: 2 }, { Origin: 'https://untrusted.invalid' })).status,
    403,
  );
  assert.deepEqual(calls.at(-1), ['logs', 1], 'a supplied target is ignored');
});
