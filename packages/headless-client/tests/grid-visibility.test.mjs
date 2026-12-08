import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeInterfaceComponents } from '../src/interface/components.ts';
import { visibleGridSlots } from '../src/interface/grid-visibility.ts';
import { archive, itemGrid, label, positionedLayer } from './interface-fixture.mjs';

const open = {
  hidden: () => false,
  layoutKnown: () => true,
  scroll: () => 0,
};

/** A 100x70 root holding a scrollable 100x70 layer with a 2x6 grid (slots 32+3 apart rows). */
function bank() {
  return decodeInterfaceComponents(
    archive(
      positionedLayer(1, [{ id: 2, x: 0, y: 0 }], 100, 200, 0),
      positionedLayer(2, [{ id: 3, x: 5, y: 5 }], 100, 70, 212),
      itemGrid(3, { width: 2, height: 6 }),
    ),
  );
}

test('only slots fully inside the scrolled layer clip are visible', () => {
  const components = bank();
  const first = visibleGridSlots(components, 1, open).get(3);
  assert.ok(first);
  assert.equal(first.total, 12);
  // Grid margins are 4 and 3; rows are 35 pixels apart from y = 5, so only the first row fits the 70-pixel clip.
  assert.deepEqual(first.slots, [0, 1]);
  const scrolled = visibleGridSlots(components, 1, { ...open, scroll: () => 40 }).get(3);
  assert.deepEqual(scrolled.slots, [2, 3, 4, 5]);
});

test('bank drag client code preserves grid visibility while unknown codes fail closed', () => {
  const grid = (clientCode) =>
    decodeInterfaceComponents(
      archive(
        positionedLayer(1, [{ id: 2, x: 0, y: 0 }], 100, 70, 0),
        positionedLayer(2, [{ id: 3, x: 5, y: 5 }], 100, 70, 212),
        itemGrid(3, { width: 2, height: 6, clientCode }),
      ),
    );
  assert.deepEqual(visibleGridSlots(grid(206), 1, open).get(3).slots, [0, 1]);
  assert.deepEqual(
    visibleGridSlots(grid(206), 1, { ...open, scroll: () => 40 }).get(3).slots,
    [2, 3, 4, 5],
  );
  assert.equal(visibleGridSlots(grid(207), 1, open).has(3), false);
});

test('scroll is clamped, and an unknown scroll or layout shows nothing', () => {
  const components = bank();
  const clamped = visibleGridSlots(components, 1, { ...open, scroll: () => 9999 }).get(3);
  assert.deepEqual(clamped.slots, [8, 9, 10, 11]);
  assert.equal(visibleGridSlots(components, 1, { ...open, scroll: () => null }).has(3), false);
  assert.equal(
    visibleGridSlots(components, 1, { ...open, layoutKnown: (id) => id !== 2 }).has(3),
    false,
  );
  assert.equal(
    visibleGridSlots(components, 1, { ...open, hidden: (id) => id === 3 }).has(3),
    false,
  );
});

test('a later painted component over a slot hides it, an earlier one does not', () => {
  const later = decodeInterfaceComponents(
    archive(
      positionedLayer(
        1,
        [
          { id: 2, x: 0, y: 0 },
          { id: 4, x: 5, y: 5 },
        ],
        100,
        70,
        0,
      ),
      positionedLayer(2, [{ id: 3, x: 5, y: 5 }], 100, 70, 0),
      itemGrid(3, { width: 2, height: 1 }),
      label(4),
    ),
  );
  assert.deepEqual(visibleGridSlots(later, 1, open).get(3).slots, [1]);
  const earlier = decodeInterfaceComponents(
    archive(
      positionedLayer(
        1,
        [
          { id: 4, x: 5, y: 5 },
          { id: 2, x: 0, y: 0 },
        ],
        100,
        70,
        0,
      ),
      positionedLayer(2, [{ id: 3, x: 5, y: 5 }], 100, 70, 0),
      itemGrid(3, { width: 2, height: 1 }),
      label(4),
    ),
  );
  assert.deepEqual(visibleGridSlots(earlier, 1, open).get(3).slots, [0, 1]);
});

test('unknown roots and cyclic or oversized trees fail closed', () => {
  const components = bank();
  assert.equal(visibleGridSlots(components, 999, open).size, 0);
  const cyclic = decodeInterfaceComponents(
    archive(positionedLayer(1, [{ id: 1, x: 0, y: 0 }], 100, 100, 0)),
  );
  assert.equal(visibleGridSlots(cyclic, 1, open).size, 0);
});

test('a later layer with unknown layout hides slots under its parent area', () => {
  const components = decodeInterfaceComponents(
    archive(
      positionedLayer(
        1,
        [
          { id: 2, x: 0, y: 0 },
          { id: 4, x: 90, y: 60 },
        ],
        100,
        70,
        0,
      ),
      positionedLayer(2, [{ id: 3, x: 5, y: 5 }], 100, 70, 0),
      itemGrid(3, { width: 2, height: 1 }),
      positionedLayer(4, [], 5, 5, 0),
    ),
  );
  assert.deepEqual(visibleGridSlots(components, 1, open).get(3).slots, [0, 1]);
  const moved = visibleGridSlots(components, 1, { ...open, layoutKnown: (id) => id !== 4 });
  assert.deepEqual(moved.get(3).slots, []);
});
