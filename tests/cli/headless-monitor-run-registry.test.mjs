import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRunRegistry } from '../../tools/headless-monitor/run-registry.mjs';

test('run lookup and delayed detach cannot cross bot generations', () => {
  const registry = createRunRegistry();
  const first = randomUUID();
  const next = randomUUID();
  const a = { label: 'first' };
  const b = { label: 'next' };
  const old = registry.attach('test', first, a);
  assert.equal(registry.resolve('test', first), a);
  assert.equal(registry.resolve('adrian', first), null);
  assert.equal(old.detach(), true);
  const current = registry.attach('test', next, b);
  assert.equal(old.current(), false);
  assert.equal(old.detach(), false);
  assert.equal(registry.resolve('test', first), null);
  assert.equal(registry.resolve('test', next), b);
  assert.equal(current.current(), true);
  assert.throws(() => registry.attach('adrian', first, {}), { message: 'MONITOR_RUN_REUSED' });
  registry.close();
  assert.equal(current.current(), false);
  assert.equal(registry.resolve('test', next), null);
});

test('rejects malformed and over-limit attachments', () => {
  const registry = createRunRegistry();
  assert.throws(() => registry.attach('../bad', randomUUID(), {}), {
    message: 'INVALID_MONITOR_RUN',
  });
  for (let i = 0; i < 8; i++) registry.attach(`bot-${i}`, randomUUID(), {});
  assert.throws(() => registry.attach('extra', randomUUID(), {}), { message: 'MONITOR_RUN_LIMIT' });
});
