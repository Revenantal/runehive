import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeInterfaceComponents } from '../src/interface/components.ts';
import { InterfaceTracker } from '../src/state/interfaces.ts';
import { archive, graphicButton, positionedLayer } from './interface-fixture.mjs';

const word = (n) => [n >> 8, n & 255];
const selector = ({ buttonType = 5, comparators = [[1, 7]], scripts = [[5, 42, 0]] } = {}) => {
  const graphic = graphicButton(2);
  graphic[3] = buttonType;
  return [
    ...graphic.slice(0, 12),
    comparators.length,
    ...comparators.flatMap(([kind, value]) => [kind, ...word(value)]),
    scripts.length,
    ...scripts.flatMap((script) => [...word(script.length), ...script.flatMap(word)]),
    ...graphic.slice(14),
  ];
};
const decode = (options) => decodeInterfaceComponents(archive(selector(options))).get(2);

test('retains only a single select-button pushvar equality expression', () => {
  assert.deepEqual(decode().selector, { varp: 42, value: 7 });
  assert.equal(decode().conditional, true);
  for (const options of [
    { buttonType: 1 },
    { comparators: [] },
    { comparators: [[0, 7]] },
    { comparators: [[2, 7]] },
    {
      comparators: [
        [1, 7],
        [1, 8],
      ],
    },
    { scripts: [] },
    {
      scripts: [
        [5, 42, 0],
        [5, 43, 0],
      ],
    },
    { scripts: [[5, 42]] },
    { scripts: [[5, 42, 0, 0]] },
    { scripts: [[6, 42, 0]] },
    { scripts: [[5, 42, 1]] },
  ]) {
    assert.equal(decode(options).selector, null, JSON.stringify(options));
  }
  assert.equal(decodeInterfaceComponents(archive(graphicButton(2))).get(2).selector, null);
});

test('rejects truncated selector data instead of retaining partial metadata', () => {
  const bytes = archive(selector());
  for (let length = 0; length < bytes.length; length++) {
    assert.throws(() => decodeInterfaceComponents(bytes.subarray(0, length)), /TRUNCATED|INVALID/);
  }
});

test('selector metadata never changes main visibility or leaks into snapshots, including stale views', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(positionedLayer(1, [{ id: 2, x: 1, y: 1 }], 100, 100), selector()),
    ),
  );
  tracker.apply({ name: 'IF_OPENMAIN', payload: Uint8Array.of(0, 1) });
  const view = tracker.mainInterface();
  assert.equal(view.status, 'known');
  assert.equal(view.main.complete, false);
  assert.equal(
    view.main.components.some((component) => component.id === 2),
    false,
  );
  assert.equal(JSON.stringify(view).includes('selector'), false);
  tracker.invalidate();
  const stale = tracker.mainInterface();
  assert.equal(stale.status, 'stale');
  assert.equal(stale.main.complete, false);
  assert.equal(JSON.stringify(stale).includes('selector'), false);
});
