import { test } from 'node:test';
import assert from 'node:assert/strict';
import { observedGrant } from '../../tools/headless-client/dev-grant-evidence.mjs';

const view = (revision, slots, status = 'known') => ({
  revision,
  changes: revision - 4,
  slots,
  status,
});
const stack = (slot, item, count) => ({ slot, item, count });

test('settlement evidence counts an increase on a preexisting stack without disturbing unrelated items', () => {
  const before = view(4, [stack(0, 10, 5), stack(1, 20, 2)]);
  assert.equal(observedGrant(before, view(5, [stack(0, 10, 8), stack(1, 20, 2)]), 10, 3), true);
  assert.equal(observedGrant(before, view(5, [stack(0, 10, 8), stack(1, 20, 1)]), 10, 3), false);
  assert.equal(observedGrant(before, view(5, [stack(0, 10, 5), stack(1, 20, 2)]), 10, 3), false);
});

test('stale, missing, multiple and unrelated packet observations remain uncertain', () => {
  const before = view(4, [stack(0, 20, 1)]);
  const added = [stack(0, 20, 1), stack(1, 10, 1)];
  assert.equal(observedGrant(before, view(4, added), 10, 1), false);
  assert.equal(observedGrant(before, view(6, added), 10, 1), false);
  assert.equal(observedGrant(before, view(5, added, 'stale'), 10, 1), false);
  assert.equal(observedGrant(before, view(5, added), undefined, 1), false);
  assert.equal(observedGrant(before, { ...view(5, added), changes: 3 }, 10, 1), false);
  assert.equal(observedGrant(before, view(5, added), 10, 1), true);
});
