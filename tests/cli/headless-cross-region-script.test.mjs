import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from '../../tools/headless-client/scripts/navigation/cross-region.mjs';

/** A fake player that walks instantly, optionally refusing a few legs before sending. */
function fake(tile, { refuse = 0, fail = false } = {}) {
  const state = { tile: { ...tile }, refused: 0 };
  const walks = [];
  return {
    walks,
    player: {
      position: () => ({ status: 'known', tile: { ...state.tile } }),
      walkTo: async (target) => {
        if (state.refused < refuse) {
          state.refused++;
          return { status: 'unknown', reason: 'walking-not-prepared', requestSent: false };
        }
        walks.push(target);
        if (fail)
          return { status: 'unknown', reason: 'deadline-or-cancellation', requestSent: true };
        state.tile = { ...target };
        return { status: 'completed', reason: 'arrival-observed', requestSent: true };
      },
    },
  };
}

/** Runs the script briefly; it idles afterwards until stopped. */
async function runBriefly(player, ms = 100) {
  const controller = new AbortController();
  const done = run(player, controller.signal);
  await new Promise((resolve) => setTimeout(resolve, ms));
  controller.abort();
  await done;
}

test('walks in short legs to the nearest region edge and beyond it', async () => {
  const { player, walks } = fake({ x: 3205, z: 3230, level: 0 });
  await runBriefly(player);
  // The west edge at x=3200 is 5 tiles away, so the walk ends 8 tiles past it.
  assert.equal(walks.at(-1).x, 3192);
  assert.ok(walks.every((walk) => walk.z === 3230));
  assert.ok(walks.every((walk, i) => Math.abs(walk.x - (walks[i - 1]?.x ?? 3205)) <= 6));
});

test('a leg refused before sending is retried, not abandoned', async () => {
  const { player, walks } = fake({ x: 3205, z: 3230, level: 0 }, { refuse: 1 });
  await runBriefly(player, 2600);
  assert.ok(walks.length >= 1);
});

test('a leg sent but not confirmed stops the walk', async () => {
  const { player, walks } = fake({ x: 3205, z: 3230, level: 0 }, { fail: true });
  await runBriefly(player);
  assert.equal(walks.length, 1);
});
