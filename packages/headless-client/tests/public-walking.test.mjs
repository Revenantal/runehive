import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openHostSession } from '../src/index.ts';
import { describeWalk } from '../src/session/host-walking.ts';

const inputs = {
  account: 'fixture',
  password: 'synthetic',
  deviceId: 1,
  checksums: new Uint8Array(40),
  clientSeed: Uint8Array.of(0, 0, 0, 1, 0, 0, 0, 2),
};
function transport() {
  const replies = [
    new Uint8Array(9),
    Uint8Array.of(0, 0, 0, 3, 0, 0, 0, 4),
    Uint8Array.of(2),
    Uint8Array.of(0, 0),
  ];
  return {
    writes: 0,
    async readExactly() {
      return replies.shift();
    },
    async write() {
      this.writes++;
    },
    close() {},
    startStreaming() {},
    watchFailure() {},
  };
}
const source = {
  async archive() {
    throw new Error('unexpected asset request');
  },
  async mapFile() {
    throw new Error('unexpected asset request');
  },
  bzip() {
    throw new Error('unexpected asset request');
  },
};
const destination = { x: 3200, z: 3200, level: 0 };

test('walking is absent unless the host grants it', async () => {
  const result = await openHostSession(transport(), inputs, new AbortController().signal);
  assert.equal(result.status, 'accepted');
  assert.equal(result.session.player.walkTo, undefined);
  assert.deepEqual(await result.session.prepareWalking(new AbortController().signal), {
    status: 'unavailable',
  });
});

test('a granted walk is unsent until assets are prepared from a known position', async () => {
  const socket = transport();
  const result = await openHostSession(socket, inputs, new AbortController().signal, {
    walking: { source },
  });
  assert.equal(result.status, 'accepted');
  const { session } = result;
  const loginWrites = socket.writes;
  assert.deepEqual(Object.keys(session.player).sort(), [
    'dialogue',
    'groundItems',
    'interfaces',
    'inventory',
    'isIdle',
    'levelChanges',
    'localAnimation',
    'localHitmarks',
    'mainInterface',
    'messages',
    'npcs',
    'position',
    'publicChat',
    'runEnergy',
    'runMode',
    'skills',
    'walkTo',
  ]);
  assert.ok(Object.isFrozen(session.player));
  assert.deepEqual(await session.player.walkTo(destination, new AbortController().signal), {
    status: 'unknown',
    reason: 'walking-not-prepared',
    requestSent: false,
  });
  assert.deepEqual(await session.prepareWalking(new AbortController().signal), {
    status: 'unavailable',
  });
  assert.equal(socket.writes, loginWrites);
});

test('only recognized refusals are reported as unsent', () => {
  for (const reason of ['no-route-in-scene', 'scene-or-position-unavailable', 'action-unresolved'])
    assert.equal(describeWalk({ status: 'unknown', reason }).requestSent, false);
  for (const reason of [
    'request-outcome-unknown',
    'deadline-or-cancellation',
    'observation-invalidated',
    'arrival-observed',
    'something-new',
  ])
    assert.equal(describeWalk({ status: 'unknown', reason }).requestSent, true);
});

test('interaction needs both the walking and interaction grants', async () => {
  const open = (options) =>
    openHostSession(transport(), inputs, new AbortController().signal, options);
  const walkingOnly = await open({ walking: { source } });
  assert.equal(walkingOnly.session.player.nearbyLocations, undefined);
  assert.equal(walkingOnly.session.player.interact, undefined);
  const interactionOnly = await open({ interaction: true });
  assert.equal(interactionOnly.session.player.interact, undefined);
  const both = await open({ walking: { source }, interaction: true });
  assert.deepEqual(Object.keys(both.session.player).sort(), [
    'dialogue',
    'groundItems',
    'interact',
    'interfaces',
    'inventory',
    'isIdle',
    'levelChanges',
    'localAnimation',
    'localHitmarks',
    'mainInterface',
    'messages',
    'nearbyLocations',
    'nearbyObjects',
    'npcs',
    'position',
    'publicChat',
    'runEnergy',
    'runMode',
    'skills',
    'walkTo',
  ]);
  assert.deepEqual(both.session.player.nearbyLocations(), { status: 'unknown' });
  assert.deepEqual(both.session.player.nearbyObjects(), { status: 'unknown' });
  const refused = await both.session.player.interact(null, 1, new AbortController().signal);
  assert.deepEqual(
    [refused.reason, refused.requestSent],
    ['location-or-option-unavailable', false],
  );
});

test('NPC and dialogue actions need the dialogue grant, and its definitions load in the background', async () => {
  const requested = [];
  const dialogueSource = {
    ...source,
    async archive(name) {
      requested.push(name);
      throw new Error('synthetic failure');
    },
  };
  const none = await openHostSession(transport(), inputs, new AbortController().signal);
  assert.equal(none.session.player.interactNpc, undefined);
  assert.equal(none.session.player.continueDialogue, undefined);
  assert.equal(none.session.player.chooseDialogue, undefined);
  assert.deepEqual(none.session.player.dialogue(), { status: 'unknown', page: null });
  assert.equal(none.session.player.interfaces().status, 'unknown');
  const granted = await openHostSession(transport(), inputs, new AbortController().signal, {
    dialogue: { source: dialogueSource },
  });
  for (const name of [
    'interactNpc',
    'continueDialogue',
    'chooseDialogue',
    'pressMainButton',
    'setRunMode',
    'containers',
    'scrollContainer',
    'interactContainer',
    'interactInventory',
  ])
    assert.equal(typeof granted.session.player[name], 'function');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(requested, ['interface']);
  // The failed load leaves dialogue unknown and the actions refuse without sending.
  assert.equal(granted.session.player.dialogue().status, 'unknown');
  const refused = await granted.session.player.continueDialogue(new AbortController().signal);
  assert.deepEqual([refused.reason, refused.requestSent], ['dialogue-unavailable', false]);
  granted.session.close();
  none.session.close();
});
