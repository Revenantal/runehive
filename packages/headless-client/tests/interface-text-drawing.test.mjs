import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeInterfaceComponents } from '../src/interface/components.ts';
import { InterfaceTracker } from '../src/state/interfaces.ts';
import { archive, label, positionedLayer } from './interface-fixture.mjs';

const text = (value) => [...Buffer.from(`${value}\n`, 'latin1')];
const styled = (id, normal, active, center = 0, font = 0, shadow = 0) => [
  ...label(id).slice(0, 14),
  center,
  font,
  shadow,
  ...text(normal),
  ...text(active),
  ...new Array(16).fill(0),
];
const drawing = (center, font, shadow, active = '') =>
  decodeInterfaceComponents(archive(styled(2, 'Visible', active, center, font, shadow))).get(2)
    .textDrawing;

test('retains pinned font, centering, shadow and active text fields', () => {
  assert.deepEqual(drawing(0, 1, 1, 'Selected'), {
    kind: 'known',
    font: 1,
    centered: false,
    shadowed: true,
    activeText: 'Selected',
  });
  assert.deepEqual(drawing(1, 3, 0), {
    kind: 'known',
    font: 3,
    centered: true,
    shadowed: false,
    activeText: '',
  });
  assert.deepEqual(drawing(0, 0, 0, 'x'.repeat(256)).activeText, 'x'.repeat(256));
});

test('withholds unsupported style bytes and overlong alternate text without losing alignment', () => {
  for (const args of [
    [2, 1, 1, 'x'],
    [0, 4, 0, 'x'],
    [0, 1, 2, 'x'],
    [0, 1, 0, 'x'.repeat(200000)],
  ]) {
    const [center, font, shadow, active] = args;
    const components = decodeInterfaceComponents(
      archive(styled(2, 'Visible', active, center, font, shadow), styled(3, 'Next', '', 1, 2, 1)),
    );
    assert.deepEqual(components.get(2).textDrawing, { kind: 'unsupported' });
    assert.deepEqual(components.get(3).textDrawing, {
      kind: 'known',
      font: 2,
      centered: true,
      shadowed: true,
      activeText: '',
    });
  }
});

test('rejects truncated text definitions', () => {
  const bytes = archive(styled(2, 'Normal', 'Alternative', 1, 3, 1));
  for (let n = 0; n < bytes.length; n++)
    assert.throws(() => decodeInterfaceComponents(bytes.subarray(0, n)), /TRUNCATED|INVALID/);
});

test('never exposes static drawing metadata or alternate text in main snapshots', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(1, [{ id: 2, x: 1, y: 1 }], 50, 50),
        styled(2, 'Shown', 'HostOnlyAlternate', 1, 1, 1),
      ),
    ),
  );
  tracker.apply({ name: 'IF_OPENMAIN', payload: Uint8Array.of(0, 1) });
  const view = tracker.mainInterface();
  assert.ok(view.main.components.some((component) => component.text === 'Shown'));
  assert.equal(JSON.stringify(view).includes('HostOnlyAlternate'), false);
  assert.equal(JSON.stringify(view).includes('textDrawing'), false);
  tracker.invalidate();
  assert.equal(JSON.stringify(tracker.mainInterface()).includes('HostOnlyAlternate'), false);
});
