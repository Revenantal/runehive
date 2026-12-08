import type { InterfaceComponent, InterfaceComponents } from './components.ts';
import { gridSlotRect } from './grid-geometry.ts';
import type { GridSlotRect } from './grid-geometry.ts';

/** What the caller knows about live component state; unknown values must fail closed. */
export type GridVisibilityState = Readonly<{
  /** Whether the server or definition hides a component; `true` removes it and its children. */
  hidden: (id: number) => boolean;
  /** Whether the client's own layout of this component is still the definition's. */
  layoutKnown: (id: number) => boolean;
  /** The ordinary player's local scroll offset of a layer, or null when unknown. */
  scroll: (id: number) => number | null;
}>;

/** The slots of one item grid that a player at the current local scroll positions could click. */
export type VisibleGrid = Readonly<{
  id: number;
  /** Slot indexes whose entire nominal rectangle is inside every ancestor and unpainted later. */
  slots: readonly number[];
  /** The grid's slot count, so callers can tell hidden slots from absent ones. */
  total: number;
  /** The raster rectangle of each visible slot, relative to the interface root. */
  rects: ReadonlyMap<number, GridSlotRect>;
  /** The nearest scrollable layer around the grid and its local offset and limit, or null. */
  scroller: Readonly<{ layer: number; offset: number; limit: number }> | null;
}>;

type Painted = Readonly<{ id: number; left: number; top: number; right: number; bottom: number }>;
type Scroller = Readonly<{ layer: number; offset: number; limit: number }>;
type Pending = {
  scroller: Scroller | null;
  grid: InterfaceComponent;
  origin: { x: number; y: number };
  clip: Clip;
  order: number;
};
type Clip = Readonly<{ left: number; top: number; right: number; bottom: number }>;

const MAX_COMPONENTS = 5000;
// Revision 274 CC_BANKMODE only selects the client's bank drag arrangement; it does not alter
// item-grid geometry or the numbered inventory menu options.
const BANK_DRAG_MODE_CLIENT_CODE = 206;

/** Largest legal scroll offset for a layer. */
function maxScroll(layer: InterfaceComponent): number {
  return Math.max(0, (layer.scrollHeight ?? 0) - layer.height);
}

/**
 * Computes which item-grid slots are fully inside the interface's clips at the given local scroll
 * offsets. Components are traversed in the client's drawing order; any later-painted component
 * whose declared rectangle overlaps a slot, or any unknown layout, state or scroll, hides it.
 * Declared dimensions are not proof of every painted pixel, so this is a conservative filter: it
 * never claims a slot is visible because nothing was found, only because every check passed.
 */
export function visibleGridSlots(
  components: InterfaceComponents,
  rootId: number,
  state: GridVisibilityState,
): ReadonlyMap<number, VisibleGrid> {
  const root = components.get(rootId);
  const result = new Map<number, VisibleGrid>();
  if (!root) return result;
  const painted: Painted[] = [];
  const grids: Pending[] = [];
  const visited = new Set<number>();
  /** Walks one component in drawing order, with its raster origin and effective clip. */
  const walk = (
    component: InterfaceComponent,
    x: number,
    y: number,
    clip: Clip | null,
    scroller: Scroller | null,
  ): void => {
    if (visited.has(component.id) || visited.size >= MAX_COMPONENTS) return;
    visited.add(component.id);
    if (state.hidden(component.id)) return;
    // An item grid's width and height are slot counts, not pixels; the grid does not clip itself.
    const grid = component.type === 2 ? component.inventory : undefined;
    const pixelWidth = grid
      ? component.width * (32 + grid.marginX) - grid.marginX
      : component.width;
    const pixelHeight = grid
      ? component.height * (32 + grid.marginY) - grid.marginY
      : component.height;
    const own: Clip = { left: x, top: y, right: x + pixelWidth, bottom: y + pixelHeight };
    const effective: Clip | null =
      clip === null
        ? own
        : grid
          ? clip
          : {
              left: Math.max(clip.left, own.left),
              top: Math.max(clip.top, own.top),
              right: Math.min(clip.right, own.right),
              bottom: Math.min(clip.bottom, own.bottom),
            };
    const known = state.layoutKnown(component.id) && !component.conditional;
    if (component.type === 0) {
      const raw = state.scroll(component.id);
      const scroll =
        raw === null || !Number.isSafeInteger(raw)
          ? null
          : Math.min(Math.max(raw, 0), maxScroll(component));
      // An unknown scroll or layout makes the subtree unusable, and its real position unknown, so it
      // is treated as painting over the whole area of its parent.
      if (!known || scroll === null || component.clientCode !== 0) {
        const area = clip ?? own;
        painted.push({ id: component.id, ...area });
        return;
      }
      component.children.forEach((childId, index) => {
        const child = components.get(childId);
        const position = component.childPositions[index];
        if (!child || !position) return;
        walk(
          child,
          x + position.x,
          y + position.y - scroll,
          effective,
          component.scrollable
            ? { layer: component.id, offset: scroll, limit: maxScroll(component) }
            : scroller,
        );
      });
      return;
    }
    painted.push({ id: component.id, ...own });
    if (
      component.type === 2 &&
      component.inventory &&
      known &&
      (component.clientCode === 0 || component.clientCode === BANK_DRAG_MODE_CLIENT_CODE)
    )
      grids.push({
        scroller,
        grid: component,
        origin: { x, y },
        clip: effective ?? own,
        order: painted.length,
      });
  };
  walk(root, 0, 0, null, null);
  for (const pending of grids) {
    const { grid, origin, clip } = pending;
    const total = grid.width * grid.height;
    const slots: number[] = [];
    const rects = new Map<number, GridSlotRect>();
    for (let slot = 0; slot < total && slot < 4096; slot++) {
      const rect = gridSlotRect(grid, slot, origin);
      if (!rect) continue;
      if (
        rect.left < clip.left ||
        rect.top < clip.top ||
        rect.right > clip.right ||
        rect.bottom > clip.bottom
      )
        continue;
      const covered = painted
        .slice(pending.order)
        .some(
          (other) =>
            other.id !== grid.id &&
            other.left < rect.right &&
            rect.left < other.right &&
            other.top < rect.bottom &&
            rect.top < other.bottom,
        );
      if (covered) continue;
      slots.push(slot);
      rects.set(slot, rect);
    }
    result.set(grid.id, { id: grid.id, slots, total, rects, scroller: pending.scroller });
  }
  return result;
}
