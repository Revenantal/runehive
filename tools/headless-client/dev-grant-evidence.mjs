/** Compares one fresh backpack packet with an unchanged baseline, without attributing its cause. */
export function observedGrant(baseline, current, expectedItem, count) {
  if (
    baseline?.status !== 'known' ||
    current?.status !== 'known' ||
    !Number.isSafeInteger(baseline.revision) ||
    !Number.isSafeInteger(baseline.changes) ||
    current.revision !== baseline.revision + 1 ||
    !Number.isSafeInteger(expectedItem) ||
    expectedItem < 0 ||
    !Number.isSafeInteger(count) ||
    count < 1
  )
    return false;
  const other = (snapshot) => snapshot.slots.filter((slot) => slot.item !== expectedItem);
  if (JSON.stringify(other(baseline)) !== JSON.stringify(other(current))) return false;
  const before = new Map(
    baseline.slots
      .filter((slot) => slot.item === expectedItem)
      .map((slot) => [slot.slot, slot.count]),
  );
  const after = new Map(
    current.slots
      .filter((slot) => slot.item === expectedItem)
      .map((slot) => [slot.slot, slot.count]),
  );
  if ([...before].some(([slot, value]) => (after.get(slot) ?? 0) < value)) return false;
  const changed = [...after].filter(([slot, value]) => value !== (before.get(slot) ?? 0)).length;
  if (current.changes - baseline.changes !== changed) return false;
  const total = (snapshot) =>
    snapshot.slots.reduce((sum, slot) => sum + (slot.item === expectedItem ? slot.count : 0), 0);
  return total(current) - total(baseline) === count;
}
