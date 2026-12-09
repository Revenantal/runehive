import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeInterfaceComponents } from '../src/interface/components.ts';
import { InterfaceTracker } from '../src/state/interfaces.ts';
import { archive, graphicButton, positionedLayer } from './interface-fixture.mjs';

const text = (value) => [...Buffer.from(`${value}\n`, 'latin1')];
const graphic = (id, normal, active) => [
  ...graphicButton(id).slice(0, 14),
  ...text(normal),
  ...text(active),
  ...text(''),
];
const decode = (normal, active) =>
  decodeInterfaceComponents(archive(graphic(2, normal, active))).get(2);

test('retains distinct normal and active sprite references in their binary order', () => {
  assert.deepEqual(decode('shape_set,2', 'shape_set,3').graphics, {
    normal: { kind: 'sprite', name: 'shape_set', index: 2 },
    active: { kind: 'sprite', name: 'shape_set', index: 3 },
  });
  assert.deepEqual(decode('A_1,0', 'A_1,0').graphics, {
    normal: { kind: 'sprite', name: 'A_1', index: 0 },
    active: { kind: 'sprite', name: 'A_1', index: 0 },
  });
  assert.deepEqual(decode('', 'x,1').graphics, {
    normal: { kind: 'missing' },
    active: { kind: 'sprite', name: 'x', index: 1 },
  });
  assert.deepEqual(decode('x,1', '').graphics.active, { kind: 'missing' });
  assert.deepEqual(decode('', '').graphics, {
    normal: { kind: 'missing' },
    active: { kind: 'missing' },
  });
});

test('marks ambiguous, malformed and out-of-bound references unsupported without losing alignment', () => {
  for (const value of [
    'x',
    ',1',
    'x,',
    'x,-1',
    'x,+1',
    'x,1tail',
    'x,1,2',
    'x/y,1',
    'x.dat,1',
    'x,4096',
    'x,00000',
    `${'x'.repeat(65)},1`,
    'x'.repeat(200000),
  ]) {
    const components = decodeInterfaceComponents(
      archive(graphic(2, value, 'safe,4095'), graphic(3, 'safe,0', '')),
    );
    assert.deepEqual(
      components.get(2).graphics.normal,
      { kind: 'unsupported' },
      value.slice(0, 80),
    );
    assert.deepEqual(components.get(2).graphics.active, {
      kind: 'sprite',
      name: 'safe',
      index: 4095,
    });
    assert.deepEqual(components.get(3).graphics.normal, { kind: 'sprite', name: 'safe', index: 0 });
  }
  assert.deepEqual(decode('safe,0', '../asset,1').graphics.active, { kind: 'unsupported' });
  const longest = `${'x'.repeat(64)},4095`;
  assert.deepEqual(decode(longest, '').graphics.normal, {
    kind: 'sprite',
    name: 'x'.repeat(64),
    index: 4095,
  });
});

test('rejects truncated graphic references instead of treating them as missing', () => {
  const bytes = archive(graphic(2, 'name,1', 'name,2'));
  for (let length = 0; length < bytes.length; length++)
    assert.throws(() => decodeInterfaceComponents(bytes.subarray(0, length)), /TRUNCATED|INVALID/);
});

test('main snapshots never reveal host-only graphic references', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(1, [{ id: 2, x: 1, y: 1 }], 50, 50),
        graphic(2, 'secret_name,1', 'secret_name,2'),
      ),
    ),
  );
  tracker.apply({ name: 'IF_OPENMAIN', payload: Uint8Array.of(0, 1) });
  const view = tracker.mainInterface();
  assert.equal(view.main.complete, true);
  assert.ok(view.main.components.some((component) => component.id === 2));
  assert.equal(JSON.stringify(view).includes('secret_name'), false);
  assert.equal(JSON.stringify(view).includes('graphics'), false);
  tracker.invalidate();
  assert.equal(tracker.mainInterface().status, 'stale');
  assert.equal(JSON.stringify(tracker.mainInterface()).includes('secret_name'), false);
});
