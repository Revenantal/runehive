import type { InterfaceComponents } from './components.ts';

/** Checks only definition structure, without implying provenance, live state or visibility. */
export function matchesBankSelectorDefinition(components: InterfaceComponents): boolean {
  const visited = new Set<number>();
  const pending = [5292];
  while (pending.length > 0) {
    const id = pending.pop();
    if (id === undefined || visited.has(id)) return false;
    const component = components.get(id);
    if (!component || component.children.length !== component.childPositions.length) return false;
    visited.add(id);
    pending.push(...component.children);
  }
  const note = components.get(5386);
  const item = components.get(5387);
  return (
    visited.has(5386) &&
    visited.has(5387) &&
    note?.id === 5386 &&
    note.buttonType === 5 &&
    note.selector?.varp === 115 &&
    note.selector.value === 1 &&
    item?.id === 5387 &&
    item.buttonType === 5 &&
    item.selector?.varp === 115 &&
    item.selector.value === 0
  );
}
