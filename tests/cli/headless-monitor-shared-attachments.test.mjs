import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createHeadlessMonitor } from '../../packages/headless-monitor/src/index.ts';
import { createSharedAttachments } from '../../tools/headless-monitor/shared-attachments.mjs';

const script = { name: 'idle.mjs', source: 'export async function run() {}' };

test('two runs publish separately and old generations cannot affect replacements', async () => {
  const monitor = createHeadlessMonitor({ now: () => 42 });
  const shared = createSharedAttachments(monitor);
  const runA = randomUUID();
  const runB = randomUUID();
  const a = await shared.attach({ id: 'test', run: runA, label: 'Test', script });
  const b = await shared.attach({ id: 'adrian', run: runB, label: 'Adrian', script });
  assert.equal(a.update('setSession', 'active'), true);
  assert.equal(b.update('setSession', 'connecting'), true);
  assert.equal(a.receiveReplay({ type: 'begin', sequence: 0 }), true);
  assert.equal(a.receiveReplay({ type: 'frame', sequence: 1, data: 'AQ==' }), true);
  assert.equal(shared.replay('adrian', runA), null);
  assert.equal(shared.replay('test', runA).range().packets, 1);
  assert.equal(shared.replay('adrian', runB).range(), null);
  await a.detach();
  const replacement = await shared.attach({ id: 'test', run: randomUUID(), label: 'Test', script });
  assert.equal(a.update('setSession', 'closed'), false);
  assert.equal(a.receiveReplay({ type: 'begin', sequence: 0 }), false);
  assert.equal(shared.replay('test', runA), null);
  assert.notEqual(replacement.coreRun, a.coreRun);
  assert.equal(
    monitor.snapshot().characters.find((item) => item.id === 'adrian').session,
    'connecting',
  );
  await shared.close();
  assert.equal(b.update('setSession', 'closed'), false);
  monitor.close();
});

test('closing while attaching does not retain a late publisher', async () => {
  const monitor = createHeadlessMonitor({ now: () => 42 });
  const shared = createSharedAttachments(monitor);
  const pending = shared.attach({ id: 'test', run: randomUUID(), label: 'Test', script });
  await shared.close();
  await assert.rejects(pending, { message: 'MONITOR_CLOSED' });
  monitor.close();
});
