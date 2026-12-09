import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeInterfaceComponents } from '../src/interface/components.ts';
import { InterfaceTracker } from '../src/state/interfaces.ts';
import { archive, graphicButton, label, positionedLayer } from './interface-fixture.mjs';

const withOverLayer = (component, encoded) => [
  ...component.slice(0, 11),
  ...encoded,
  ...component.slice(12),
];
const colors = (normal, active) => [...new Array(8).fill(0), ...normal, ...active];
const styled = (id, normal, active) => {
  const component = label(id);
  return [...component.slice(0, -16), ...colors(normal, active)];
};

test('decodes absent and full-range over-layer IDs without confusing zero with absent', () => {
  const components = decodeInterfaceComponents(
    archive(
      graphicButton(1),
      withOverLayer(graphicButton(2), [1, 0]),
      withOverLayer(graphicButton(3), [2, 35]),
      withOverLayer(graphicButton(4), [255, 255]),
    ),
  );
  assert.equal(components.get(1).overLayerId, null);
  assert.equal(components.get(2).overLayerId, 0);
  assert.equal(components.get(3).overLayerId, 291);
  assert.equal(components.get(4).overLayerId, 65279);
  assert.equal(components.get(4).hoverColors, null);
});

test('retains signed normal and active hover colors in client order', () => {
  const components = decodeInterfaceComponents(
    archive(styled(2, [255, 0, 0, 1], [0, 18, 52, 86]), styled(3, [0, 0, 0, 0], [128, 0, 0, 0])),
  );
  assert.deepEqual(components.get(2).hoverColors, { normal: -16777215, active: 0x123456 });
  assert.deepEqual(components.get(3).hoverColors, { normal: 0, active: -2147483648 });
  const rect = [
    ...graphicButton(4)
      .slice(0, 14)
      .map((byte, index) => (index === 2 ? 3 : index === 3 ? 0 : byte)),
    1,
    ...colors([0, 0, 0, 7], [0, 0, 0, 8]),
  ];
  assert.deepEqual(decodeInterfaceComponents(archive(rect)).get(4).hoverColors, {
    normal: 7,
    active: 8,
  });
});

test('rejects truncated hover targets and colors rather than guessing defaults', () => {
  const missingTarget = archive(withOverLayer(graphicButton(2), [1, 42])).subarray(0, 14);
  assert.throws(() => decodeInterfaceComponents(missingTarget), /TRUNCATED|INVALID/);
  const bytes = archive(styled(2, [1, 2, 3, 4], [5, 6, 7, 8]));
  for (let n = 0; n < bytes.length; n++)
    assert.throws(() => decodeInterfaceComponents(bytes.subarray(0, n)), /TRUNCATED|INVALID/);
});

test('open and unopened snapshots never expose hover definition metadata', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(1, [{ id: 2, x: 0, y: 0 }], 50, 50),
        withOverLayer(styled(2, [1, 2, 3, 4], [5, 6, 7, 8]), [1, 99]),
        styled(3, [5, 6, 7, 8], [1, 2, 3, 4]),
      ),
    ),
  );
  assert.equal(JSON.stringify(tracker.mainInterface()).includes('hoverColors'), false);
  tracker.apply({ name: 'IF_OPENMAIN', payload: Uint8Array.of(0, 1) });
  const view = tracker.mainInterface();
  assert.equal(view.main.complete, true);
  assert.ok(view.main.components.some((component) => component.id === 2));
  assert.equal(JSON.stringify(view).includes('overLayerId'), false);
  assert.equal(JSON.stringify(view).includes('hoverColors'), false);
  assert.equal(
    view.main.components.some((component) => component.id === 3),
    false,
  );
});
