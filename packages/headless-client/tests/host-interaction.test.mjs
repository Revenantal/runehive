import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { HostInteraction } from '../src/session/host-interaction.ts';
import { GameEvidence } from '../src/state/evidence.ts';

const origin = { x: 3200, z: 3200 };
const regions = [-1, 0, 1].flatMap((dx) =>
  [-1, 0, 1].map((dz) => ({
    dx,
    dz,
    flags: new Uint8Array(4 * 4096),
    placements:
      dx === 0 && dz === 0 ? [{ id: 1, x: 30, z: 30, level: 0, shape: 10, rotation: 0 }] : [],
  })),
);
const assets = {
  origin,
  regions,
  definitions: new Map([[1, { width: 1, length: 1, blockwalk: true, active: true }]]),
  labels: new Map([[1, { name: 'Tree', options: ['Chop down', null, null, null, null] }]]),
  maximumFootprint: 1,
};
const resets = Array.from({ length: 7 }, (_, x) =>
  Array.from({ length: 7 }, (_, z) => ({
    kind: 'reset',
    zone: { x: 3224 + (x - 3) * 8, z: 3224 + (z - 3) * 8, level: 0 },
  })),
).flat();

/** Builds one fixture session whose send callback decides what the server appears to do. */
function fixture(onSend, climb = { level: 0 }, continuation) {
  const journal = {
    status: 'available',
    origin: { x: 3184, z: 3184 },
    centerZone: { x: 3224, z: 3224 },
    level: 0,
    events: [...resets, { kind: 'player-update-boundary' }],
  };
  const evidence = new GameEvidence();
  const sends = [];
  const main = { view: { status: 'known', main: null } };
  const session = {
    position: () => ({ status: 'known', tile: { x: 3226, z: 3230, level: climb.level } }),
    sceneJournal: () => ({ ...journal, events: [...journal.events] }),
    evidence,
    scene: () => ({
      origin,
      level: 0,
      grid: { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) },
      ticket: { isCurrent: () => true },
    }),
    hasUnresolvedMovement: () => false,
    mainInterface: () => main.view,
    ...(continuation && { continueWoodcuttingLevelUp: continuation }),
    async send(start, waypoints, request) {
      sends.push({ start, waypoints, request });
      onSend?.({ journal, evidence, main });
    },
  };
  return {
    interaction: new HostInteraction({ staticAssets: assets }, session),
    sends,
    main,
    evidence,
  };
}

test('lists only observed interactive locations with client labels', () => {
  const { interaction } = fixture();
  const view = interaction.nearby();
  assert.equal(view.status, 'known');
  assert.deepEqual(view.locations, [
    {
      id: 1,
      name: 'Tree',
      tile: { x: 3230, z: 3230, level: 0 },
      distance: 4,
      options: [{ number: 1, label: 'Chop down' }],
    },
  ]);
});

test('walks beside the location, sends one option, and completes on an observed replacement', async () => {
  const { interaction, sends } = fixture(({ journal, evidence }) => {
    evidence.apply({
      name: 'MESSAGE_GAME',
      payload: Uint8Array.from([...Buffer.from('You swing\n')]),
    });
    journal.events.push({
      kind: 'location',
      change: { id: 2, x: 3230, z: 3230, level: 0, shape: 10, rotation: 0 },
    });
  });
  const [tree] = interaction.nearby().locations;
  const outcome = await interaction.interact(tree, 1, AbortSignal.timeout(2000));
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.requestSent, true);
  assert.deepEqual(outcome.evidence, [
    { kind: 'message', text: 'You swing' },
    { kind: 'location-changed', tile: tree.tile, before: 1, after: 2 },
  ]);
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0].request, { x: 3230, z: 3230, id: 1, option: 1 });
  assert.deepEqual(sends[0].waypoints, [{ x: 3229, z: 3230, level: 0 }]);
});

test('composite level-up continuation retains the original tree observation', async () => {
  let treeJournal;
  let continuations = 0;
  const { interaction, evidence, sends } = fixture(
    ({ journal, evidence }) => {
      treeJournal = journal;
      evidence.apply({ name: 'UPDATE_STAT', payload: Uint8Array.from([8, 0, 0, 0, 83, 2]) });
    },
    undefined,
    async () => {
      continuations++;
      treeJournal.events.push({
        kind: 'location',
        change: { id: 2, x: 3230, z: 3230, level: 0, shape: 10, rotation: 0 },
      });
      return 'continued';
    },
  );
  evidence.apply({ name: 'UPDATE_STAT', payload: Uint8Array.from([8, 0, 0, 0, 0, 1]) });
  const [tree] = interaction.nearby().locations;
  const result = await interaction.interact(tree, 1, AbortSignal.timeout(2000), {
    until: 'location-changed',
    continueLevelUp: 'woodcutting',
    guard: { messageAfter: 0 },
  });
  assert.equal(result.status, 'completed');
  assert.equal(continuations, 1);
  assert.equal(sends.length, 1);
  assert.equal(interaction.unresolved, false);
});

test('a fresh level change holds completion until its page opens a tick later', async () => {
  let calls = 0;
  const { interaction, evidence, sends } = fixture(
    ({ journal, evidence }) => {
      // The log, the experience and the tree change arrive together; the page comes later.
      evidence.apply({ name: 'UPDATE_STAT', payload: Uint8Array.from([8, 0, 0, 0, 83, 2]) });
      journal.events.push({
        kind: 'location',
        change: { id: 2, x: 3230, z: 3230, level: 0, shape: 10, rotation: 0 },
      });
    },
    undefined,
    async () => (++calls < 3 ? 'none' : 'continued'),
  );
  evidence.apply({ name: 'UPDATE_STAT', payload: Uint8Array.from([8, 0, 0, 0, 0, 1]) });
  const [tree] = interaction.nearby().locations;
  const result = await interaction.interact(tree, 1, AbortSignal.timeout(5000), {
    until: 'location-changed',
    continueLevelUp: 'woodcutting',
    guard: { messageAfter: 0 },
  });
  assert.equal(result.status, 'completed');
  assert.equal(calls, 3, 'it kept looking until the page was continued');
  assert.equal(sends.length, 1);
});

test('a level change whose page never opens stops holding after a bound', async () => {
  let calls = 0;
  const { interaction, evidence } = fixture(
    ({ journal, evidence }) => {
      evidence.apply({ name: 'UPDATE_STAT', payload: Uint8Array.from([8, 0, 0, 0, 83, 2]) });
      journal.events.push({
        kind: 'location',
        change: { id: 2, x: 3230, z: 3230, level: 0, shape: 10, rotation: 0 },
      });
    },
    undefined,
    async () => {
      calls++;
      return 'none';
    },
  );
  evidence.apply({ name: 'UPDATE_STAT', payload: Uint8Array.from([8, 0, 0, 0, 0, 1]) });
  const [tree] = interaction.nearby().locations;
  const result = await interaction.interact(tree, 1, AbortSignal.timeout(8000), {
    until: 'location-changed',
    continueLevelUp: 'woodcutting',
    guard: { messageAfter: 0 },
  });
  assert.equal(result.status, 'completed');
  assert.ok(calls > 12 && calls < 20, `held for a bounded ${calls} looks`);
});

test('uncertain composite continuation dominates an observed tree change', async () => {
  let continuations = 0;
  const { interaction, evidence, sends } = fixture(
    ({ journal, evidence }) => {
      evidence.apply({ name: 'UPDATE_STAT', payload: Uint8Array.from([8, 0, 0, 0, 83, 2]) });
      journal.events.push({
        kind: 'location',
        change: { id: 2, x: 3230, z: 3230, level: 0, shape: 10, rotation: 0 },
      });
    },
    undefined,
    async () => {
      continuations++;
      return 'unknown';
    },
  );
  evidence.apply({ name: 'UPDATE_STAT', payload: Uint8Array.from([8, 0, 0, 0, 0, 1]) });
  const [tree] = interaction.nearby().locations;
  const result = await interaction.interact(tree, 1, AbortSignal.timeout(2000), {
    until: 'location-changed',
    continueLevelUp: 'woodcutting',
    guard: { messageAfter: 0 },
  });
  assert.deepEqual(
    [result.status, result.reason, result.requestSent],
    ['unknown', 'level-up-continuation-unknown', true],
  );
  assert.equal(interaction.unresolved, true);
  assert.equal(continuations, 1);
  assert.equal(sends.length, 1);
});

test('host guard refuses death observed after the caller snapshot before sending', async () => {
  const { interaction, sends, evidence } = fixture();
  const [tree] = interaction.nearby().locations;
  evidence.apply({
    name: 'MESSAGE_GAME',
    payload: Uint8Array.from(Buffer.from('Oh dear you are dead!\n')),
  });
  const outcome = await interaction.interact(tree, 1, AbortSignal.timeout(2000), {
    until: 'location-changed',
    guard: { messageAfter: 0 },
  });
  assert.equal(outcome.reason, 'guard-death-observed');
  assert.equal(outcome.requestSent, false);
  assert.equal(sends.length, 0);
});

test('host guard refuses unavailable or lost required tool before sending', async () => {
  const { interaction, sends, evidence } = fixture();
  const [tree] = interaction.nearby().locations;
  evidence.apply({
    name: 'UPDATE_INV_FULL',
    payload: Uint8Array.from([12, 142, 2, 0, 0, 0, 5, 72, 1]),
  });
  evidence.apply({
    name: 'UPDATE_INV_FULL',
    payload: Uint8Array.from([12, 142, 2, 0, 0, 0, 0, 0, 0]),
  });
  const outcome = await interaction.interact(tree, 1, AbortSignal.timeout(2000), {
    until: 'location-changed',
    guard: { messageAfter: 0, item: { component: 3214, slot: 1, item: 1351 } },
  });
  assert.equal(outcome.reason, 'guard-item-unavailable');
  assert.equal(outcome.requestSent, false);
  assert.equal(sends.length, 0);
});

test('death during a sent location action remains unknown even if the target changes', async () => {
  const { interaction, sends } = fixture(({ journal, evidence }) => {
    evidence.apply({
      name: 'MESSAGE_GAME',
      payload: Uint8Array.from(Buffer.from('Oh dear you are dead!\n')),
    });
    journal.events.push({
      kind: 'location',
      change: { id: 2, x: 3230, z: 3230, level: 0, shape: 10, rotation: 0 },
    });
  });
  const [tree] = interaction.nearby().locations;
  const outcome = await interaction.interact(tree, 1, AbortSignal.timeout(2000));
  assert.equal(outcome.status, 'unknown');
  assert.equal(outcome.reason, 'death-observed');
  assert.equal(outcome.requestSent, true);
  assert.equal(interaction.unresolved, true);
  assert.equal(sends.length, 1);
});

test('location action completes on an observed main interface change when requested', async () => {
  const { interaction, sends } = fixture(({ main }) => {
    main.view = {
      status: 'known',
      main: { id: 5292, revision: 1, components: [], complete: true },
    };
  });
  const [tree] = interaction.nearby().locations;
  const outcome = await interaction.interact(tree, 1, AbortSignal.timeout(2000), {
    until: 'main-interface-changed',
  });
  assert.equal(outcome.status, 'completed');
  assert.deepEqual(outcome.evidence, [
    { kind: 'main-interface-changed', before: null, after: 5292 },
  ]);
  assert.equal(sends.length, 1);
  assert.equal(interaction.unresolved, false);
});

test('interface policy refuses stale baseline and preserves unknown after no change', async () => {
  const { interaction, sends, main } = fixture();
  const [tree] = interaction.nearby().locations;
  main.view = { status: 'stale', main: null };
  const stale = await interaction.interact(tree, 1, AbortSignal.timeout(100), {
    until: 'main-interface-changed',
  });
  assert.equal(stale.reason, 'main-unavailable');
  assert.equal(stale.requestSent, false);
  main.view = { status: 'known', main: { id: 100, revision: 1, components: [], complete: true } };
  const open = await interaction.interact(tree, 1, AbortSignal.timeout(100), {
    until: 'main-interface-changed',
  });
  assert.equal(open.reason, 'main-already-open');
  assert.equal(open.requestSent, false);
  main.view = { status: 'known', main: null };
  const unknown = await interaction.interact(tree, 1, AbortSignal.timeout(100), {
    until: 'main-interface-changed',
  });
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.requestSent, true);
  assert.equal(interaction.unresolved, true);
  assert.equal(sends.length, 1);
});

test('a climb completes when the character is seen on another level', async () => {
  const climb = { level: 0 };
  const { interaction } = fixture(() => {
    climb.level = 1;
  }, climb);
  const [tree] = interaction.nearby().locations;
  const outcome = await interaction.interact(tree, 1, AbortSignal.timeout(2000));
  assert.equal(outcome.status, 'completed');
  assert.deepEqual(outcome.evidence, [{ kind: 'level-changed', before: 0, after: 1 }]);
});

test('a deadline without evidence is unknown and blocks the next action', async () => {
  const { interaction, sends } = fixture();
  const [tree] = interaction.nearby().locations;
  const first = await interaction.interact(tree, 1, AbortSignal.timeout(100));
  assert.deepEqual(
    [first.status, first.reason, first.requestSent],
    ['unknown', 'deadline-or-cancellation', true],
  );
  const second = await interaction.interact(tree, 1, AbortSignal.timeout(100));
  assert.deepEqual([second.reason, second.requestSent], ['action-unresolved', false]);
  assert.equal(sends.length, 1);
});

test('aborting a long-running observation sends no cancellation and retains uncertainty', async () => {
  const { interaction, sends } = fixture();
  const [tree] = interaction.nearby().locations;
  const controller = new AbortController();
  const pending = interaction.interact(tree, 1, controller.signal, { until: 'location-changed' });
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(sends.length, 1);
  controller.abort();
  const outcome = await pending;
  assert.deepEqual(
    [outcome.status, outcome.reason, outcome.requestSent],
    ['unknown', 'deadline-or-cancellation', true],
  );
  assert.equal(sends.length, 1);
  assert.equal(interaction.unresolved, true);
  assert.equal(
    (await interaction.interact(tree, 1, new AbortController().signal)).reason,
    'action-unresolved',
  );
});

test('long-running interaction polling removes completed abort listeners', async () => {
  const { interaction } = fixture();
  const [tree] = interaction.nearby().locations;
  const controller = new AbortController();
  const pending = interaction.interact(tree, 1, controller.signal, { until: 'location-changed' });
  await new Promise((resolve) => setTimeout(resolve, 800));
  assert.ok(getEventListeners(controller.signal, 'abort').length <= 1);
  controller.abort();
  const outcome = await pending;
  assert.deepEqual([outcome.status, outcome.requestSent], ['unknown', true]);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});

test('unlisted locations and unavailable options are refused before sending', async () => {
  const { interaction, sends } = fixture();
  const [tree] = interaction.nearby().locations;
  for (const [target, option] of [
    [{ ...tree, tile: { ...tree.tile, x: 3231 } }, 1],
    [{ ...tree, id: 9 }, 1],
    [tree, 2],
    [null, 1],
  ]) {
    const outcome = await interaction.interact(target, option, AbortSignal.timeout(100));
    assert.deepEqual(
      [outcome.reason, outcome.requestSent],
      ['location-or-option-unavailable', false],
    );
  }
  assert.equal(sends.length, 0);
});

test('human input while an interaction is active makes its outcome unknown, even with evidence', async () => {
  const { interaction } = fixture(({ journal }) => {
    // The person's own action would have produced the confirming change.
    interaction.noteHumanInput();
    journal.events.push({
      kind: 'location',
      change: { id: 2, x: 3230, z: 3230, level: 0, shape: 10, rotation: 0 },
    });
  });
  const [tree] = interaction.nearby().locations;
  const outcome = await interaction.interact(tree, 1, AbortSignal.timeout(2000));
  assert.deepEqual(
    [outcome.status, outcome.reason, outcome.requestSent],
    ['unknown', 'human-input-observed', true],
  );
  assert.equal(interaction.unresolved, true);
});

test('human input with no active interaction changes nothing', async () => {
  const { interaction } = fixture(({ journal }) =>
    journal.events.push({
      kind: 'location',
      change: { id: 2, x: 3230, z: 3230, level: 0, shape: 10, rotation: 0 },
    }),
  );
  interaction.noteHumanInput();
  const [tree] = interaction.nearby().locations;
  const outcome = await interaction.interact(tree, 1, AbortSignal.timeout(2000));
  assert.equal(outcome.status, 'completed');
});

test('target-change policy ignores other completion evidence until the location changes', async () => {
  const climb = { level: 0 };
  const { interaction } = fixture(({ journal }) => {
    climb.level = 1;
    setTimeout(
      () =>
        journal.events.push({
          kind: 'location',
          change: { id: 2, x: 3230, z: 3230, level: 0, shape: 10, rotation: 0 },
        }),
      200,
    );
  }, climb);
  const [tree] = interaction.nearby().locations;
  const outcome = await interaction.interact(tree, 1, AbortSignal.timeout(2000), {
    until: 'location-changed',
  });
  assert.equal(outcome.status, 'completed');
  assert.ok(outcome.evidence.some((item) => item.kind === 'location-changed'));
});
