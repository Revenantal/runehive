import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monitorPlayer } from '../../tools/headless-client/monitor-player.mjs';

test('host observes action calls and evidence without changing results or capabilities', async () => {
  const events = [];
  const walkResult = { status: 'unknown', reason: 'timeout', requestSent: true };
  const interactionResult = {
    status: 'completed',
    reason: 'observed',
    requestSent: true,
    evidence: [{ kind: 'message', text: 'example' }],
  };
  const player = {
    position: () => ({ status: 'unknown' }),
    walkTo: async () => walkResult,
    interact: async () => interactionResult,
  };
  const observed = monitorPlayer(player, (method, event) => events.push([method, event]));
  assert.equal(observed.nearbyLocations, undefined);
  assert.equal(await observed.walkTo({ x: 1, z: 2, level: 0 }), walkResult);
  assert.equal(
    await observed.interact({ name: 'Tree', tile: { x: 1, z: 2 } }, 1),
    interactionResult,
  );
  assert.deepEqual(
    events.map(([, event]) => [event.type, event.name]),
    [
      ['movement', 'request'],
      ['movement', 'outcome'],
      ['interaction', 'request'],
      ['message', 'game-message'],
      ['interaction', 'outcome'],
    ],
  );
  assert.equal(events[1][1].details.status, 'unknown');
});
