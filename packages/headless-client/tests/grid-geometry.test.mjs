import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeInterfaceComponents } from '../src/interface/components.ts';
import { gridSlotRect } from '../src/interface/grid-geometry.ts';
import { archive, itemGrid, layer } from './interface-fixture.mjs';

const components = decodeInterfaceComponents(
  archive(itemGrid(101, { width: 3, height: 9, offset: -2, offsetY: 7, slot: 19 }), layer(102, [])),
);
const grid = components.get(101);

test('calculates nominal grid rectangles using margins and signed per-slot offsets', () => {
  assert.deepEqual(gridSlotRect(grid, 0, { x: 10, y: 20 }), {
    left: 10,
    top: 20,
    right: 42,
    bottom: 52,
  });
  assert.deepEqual(gridSlotRect(grid, 19, { x: 10, y: 20 }), {
    left: 44,
    top: 237,
    right: 76,
    bottom: 269,
  });
  assert.deepEqual(gridSlotRect(grid, 20, { x: 10, y: 20 }), {
    left: 82,
    top: 230,
    right: 114,
    bottom: 262,
  });
});

test('rejects invalid cells, origins and components instead of inventing geometry', () => {
  for (const slot of [-1, 27, 0.5, Number.NaN])
    assert.equal(gridSlotRect(grid, slot, { x: 0, y: 0 }), null);
  assert.equal(gridSlotRect(components.get(102), 0, { x: 0, y: 0 }), null);
  assert.equal(gridSlotRect(grid, 0, { x: Number.MAX_SAFE_INTEGER, y: 0 }), null);
  assert.equal(gridSlotRect(grid, 0, { x: 0.5, y: 0 }), null);
  const shifted = {
    ...grid,
    inventory: {
      ...grid.inventory,
      slotOffsets: grid.inventory.slotOffsets.map((value, index) =>
        index === 1 ? { x: -32768, y: 0 } : value,
      ),
    },
  };
  assert.equal(gridSlotRect(shifted, 1, { x: Number.MAX_SAFE_INTEGER, y: 0 }), null);
});
