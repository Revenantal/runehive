import type { InterfaceComponent } from './components.ts';

/** A nominal 32-pixel item slot in interface-local raster coordinates. */
export type GridSlotRect = Readonly<{ left: number; top: number; right: number; bottom: number }>;

/** Calculates a nominal slot rectangle from the grid origin after parent scrolling and offsets. */
export function gridSlotRect(
  component: InterfaceComponent,
  slot: number,
  origin: Readonly<{ x: number; y: number }>,
): GridSlotRect | null {
  const grid = component.inventory;
  if (
    component.type !== 2 ||
    !grid ||
    !Number.isSafeInteger(component.width) ||
    !Number.isSafeInteger(component.height) ||
    component.width < 1 ||
    component.height < 1 ||
    !Number.isSafeInteger(component.width * component.height) ||
    !Number.isSafeInteger(slot) ||
    slot < 0 ||
    slot >= component.width * component.height ||
    !Number.isSafeInteger(origin.x) ||
    !Number.isSafeInteger(origin.y)
  )
    return null;
  const offset = slot < 20 ? grid.slotOffsets[slot] : { x: 0, y: 0 };
  if (!offset) return null;
  const columnOffset = (slot % component.width) * (32 + grid.marginX);
  const rowOffset = Math.floor(slot / component.width) * (32 + grid.marginY);
  const columnOrigin = origin.x + columnOffset;
  const rowOrigin = origin.y + rowOffset;
  if (
    ![columnOffset, rowOffset, columnOrigin, rowOrigin, offset.x, offset.y].every(
      Number.isSafeInteger,
    )
  )
    return null;
  const left = columnOrigin + offset.x;
  const top = rowOrigin + offset.y;
  const right = left + 32;
  const bottom = top + 32;
  if (![left, top, right, bottom].every(Number.isSafeInteger)) return null;
  return { left, top, right, bottom };
}
