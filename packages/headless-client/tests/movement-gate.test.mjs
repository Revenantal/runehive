import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MovementGate } from '../src/actions/movement-gate.ts';

const target = { x: 3200, z: 3201, level: 0 };

test('admits one request and completes only on the declared observed position', () => {
  const gate = new MovementGate();
  assert.equal(gate.begin(target), true);
  assert.equal(gate.begin(target), false);
  gate.observe({ ...target, level: 1 });
  assert.equal(gate.snapshot().status, 'active');
  gate.observe(target);
  assert.deepEqual(gate.snapshot(), { status: 'completed', destination: target, observed: target });
  assert.equal(gate.begin(target), true);
});

test('timeout remains gated even after a later matching observation', () => {
  const gate = new MovementGate();
  gate.begin(target);
  gate.invalidate();
  assert.equal(gate.snapshot().status, 'unknown');
  assert.equal(gate.begin(target), false);
  gate.observe({ ...target, x: 3199 });
  assert.equal(gate.snapshot().status, 'unknown');
  gate.observe(target);
  assert.equal(gate.snapshot().status, 'unknown');
  assert.equal(gate.begin(target), false);
});

test('rejects invalid targets and snapshots cannot mutate the gate', () => {
  const gate = new MovementGate();
  assert.throws(() => gate.begin({ ...target, x: Infinity }), /INVALID_DESTINATION/);
  gate.begin(target);
  gate.snapshot().destination.x = 0;
  assert.equal(gate.snapshot().destination.x, target.x);
});
