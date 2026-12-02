import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorldObserver } from '../../tools/headless-client/world-observer.mjs';

/** A scripted player whose views the test changes between observations. */
function setup() {
  const state = {
    me: { x: 3200, z: 3200, level: 0 },
    npcs: [],
    page: null,
    open: { main: null, side: null, chat: null, overlay: null },
  };
  const player = {
    position: () => ({ status: 'known', tile: state.me }),
    npcs: () => ({ status: 'known', npcs: state.npcs }),
    dialogue: () => ({ status: 'known', page: state.page }),
    interfaces: () => ({ status: 'known', open: state.open }),
  };
  const events = [];
  const observer = createWorldObserver(player, (method, event) => {
    assert.equal(method, 'event');
    events.push(event);
  });
  return { state, events, observer };
}
const npc = (index, x, z, name = 'Cook') => ({
  index,
  type: 3,
  name,
  tile: { x, z, level: 0 },
  options: [{ number: 1, label: 'Talk-to' }],
});

test('seeds a baseline and then reports only NPCs that appear near the character', () => {
  const { state, events, observer } = setup();
  state.npcs = [npc(1, 3201, 3200), npc(2, 3250, 3250)];
  observer.observe();
  assert.deepEqual(events, []);
  state.npcs = [...state.npcs, npc(3, 3203, 3201, 'Mysterious Old Man'), npc(4, 3230, 3230)];
  observer.observe();
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], {
    type: 'world',
    name: 'npc-appeared',
    level: 'info',
    details: {
      name: 'Mysterious Old Man',
      npcType: 3,
      index: 3,
      x: 3203,
      z: 3201,
      distance: 3,
      options: 'Talk-to',
    },
  });
  observer.observe();
  assert.equal(events.length, 1); // not repeated
  state.npcs = state.npcs.filter((entry) => entry.index !== 3);
  observer.observe();
  assert.equal(events.at(-1).name, 'npc-left');
  assert.equal(events.at(-1).details.name, 'Mysterious Old Man');
});

test('reports each dialogue page, option menus and the close', () => {
  const { state, events, observer } = setup();
  observer.observe();
  state.page = {
    page: 1,
    speaker: { kind: 'npc', npcType: 3, name: 'Hans' },
    lines: ['Hans', 'Hello.'],
    choices: null,
    canContinue: true,
  };
  observer.observe();
  observer.observe();
  state.page = {
    page: 2,
    speaker: { kind: 'none' },
    lines: ['Select an Option'],
    choices: [
      { number: 1, text: 'Yes' },
      { number: 2, text: 'No' },
    ],
    canContinue: false,
  };
  observer.observe();
  state.page = null;
  observer.observe();
  observer.observe();
  assert.deepEqual(
    events.map((event) => event.name),
    ['dialogue-page', 'dialogue-page', 'dialogue-closed'],
  );
  assert.equal(events[0].details.speaker, 'npc Hans');
  assert.equal(events[0].details.lines, 'Hans | Hello.');
  assert.equal(events[1].details.choices, '1. Yes | 2. No');
});

test('reports interface changes and sudden jumps, but not ordinary steps', () => {
  const { state, events, observer } = setup();
  observer.observe();
  state.me = { x: 3201, z: 3200, level: 0 };
  observer.observe();
  assert.deepEqual(events, []);
  state.open = { main: 100, side: null, chat: null, overlay: null };
  observer.observe();
  assert.deepEqual(events.at(-1).details, { main: 100, side: -1, chat: -1, overlay: -1 });
  state.me = { x: 2613, z: 3208, level: 1 };
  observer.observe();
  const jump = events.at(-1);
  assert.equal(jump.name, 'position-jump');
  assert.equal(jump.level, 'warning');
  assert.deepEqual(jump.details, {
    fromX: 3201,
    fromZ: 3200,
    fromLevel: 0,
    toX: 2613,
    toZ: 3208,
    toLevel: 1,
  });
});

test('a failing view never stops the others', () => {
  const { state, events } = setup();
  const failing = createWorldObserver(
    {
      position: () => ({ status: 'known', tile: state.me }),
      npcs: () => {
        throw new Error('broken');
      },
      dialogue: () => ({ status: 'known', page: null }),
      interfaces: () => ({
        status: 'known',
        open: { main: null, side: null, chat: null, overlay: null },
      }),
    },
    (method, event) => events.push(event),
  );
  failing.observe();
  state.me = { x: 1, z: 1, level: 0 };
  assert.doesNotThrow(() => failing.observe());
  assert.equal(events.at(-1).name, 'position-jump');
});

test('unknown position breaks jump comparisons and later reestablishes a baseline', () => {
  const { state, events } = setup();
  let known = true;
  const observer = createWorldObserver(
    {
      position: () => (known ? { status: 'known', tile: state.me } : { status: 'unknown' }),
      npcs: () => ({ status: 'unknown', npcs: [] }),
      dialogue: () => ({ status: 'unknown', page: null }),
      interfaces: () => ({ status: 'unknown' }),
    },
    (_method, event) => events.push(event),
  );
  observer.observe();
  known = false;
  observer.observe();
  state.me = { x: 1, z: 1, level: 0 };
  known = true;
  observer.observe();
  assert.deepEqual(events, []);
});
