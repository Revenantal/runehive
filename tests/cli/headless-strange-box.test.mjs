import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../../tools/headless-client/scripts/random-events/strange-box.mjs';

const signal = () => new AbortController().signal;
const player = (inventory) => ({ inventory: () => inventory });

test('solver distinguishes unknown inventory, unavailable names and absent box', async () => {
  assert.match(
    (await run(player({ backpack: { status: 'unknown', slots: [] } }), signal())).message,
    /not currently known/,
  );
  assert.match(
    (
      await run(
        player({ names: 'unavailable', backpack: { status: 'known', slots: [] } }),
        signal(),
      )
    ).message,
    /names are not available/,
  );
  assert.match(
    (await run(player({ names: 'ready', backpack: { status: 'known', slots: [] } }), signal()))
      .message,
    /No Strange box/,
  );
});

test('solver reports an observed box without an Open option', async () => {
  const inventory = {
    names: 'ready',
    backpack: { status: 'known', slots: [{ name: 'Strange box', options: [] }] },
  };
  assert.match((await run(player(inventory), signal())).message, /no available Open option/);
});

test('solver requests the observed Strange box Open option', async () => {
  const inventory = {
    names: 'ready',
    backpack: {
      status: 'known',
      slots: [
        {
          slot: 2,
          item: 123,
          count: 1,
          name: 'Strange box',
          options: [{ number: 1, label: 'Open' }],
        },
      ],
    },
  };
  let request;
  const result = await run(
    {
      inventory: () => inventory,
      mainInterface: () => ({ status: 'known', main: null }),
      interactInventory: async (action) => {
        request = action;
        return { status: 'unknown' };
      },
    },
    signal(),
  );
  assert.deepEqual(request, { slot: 2, item: 123, option: 1 });
  assert.match(result.message, /not confirmed \(unknown\)/);
});

test('resumes an open puzzle and continues only after observed box decreases', async () => {
  let count = 2;
  let open = true;
  let opens = 0;
  const pressed = [];
  const components = [
    { id: 1, type: 6, object: 3063 },
    { id: 2, type: 6, object: 3071 },
    { id: 3, type: 6, object: 3079 },
    { id: 4, type: 4, text: 'What colour is the Triangle?' },
    ...[0, 1, 2].map((i) => ({ id: 10 + i, type: 5, buttonType: 1, x: i * 20 })),
    ...['Red', 'Blue', 'Yellow'].map((text, i) => ({ id: 20 + i, type: 4, text, x: i * 20 })),
  ];
  const puzzle = { status: 'known', main: { id: 6554, revision: 1, complete: true, components } };
  const actor = {
    inventory: () => ({
      names: 'ready',
      backpack: {
        status: 'known',
        slots: count
          ? [
              {
                slot: 0,
                item: 3062,
                count,
                name: 'Strange box',
                options: [{ label: 'Open', number: 1 }],
              },
            ]
          : [],
      },
    }),
    mainInterface: () => (open ? puzzle : { status: 'known', main: null }),
    interactInventory: async () => {
      opens++;
      open = true;
      return { status: 'completed' };
    },
    pressMainButton: async (target) => {
      pressed.push(target.component);
      count--;
      open = false;
      return { status: 'completed' };
    },
  };
  const result = await run(actor, signal());
  assert.deepEqual(pressed, [10, 10]);
  assert.equal(opens, 1);
  assert.match(result.message, /No Strange box/);
});

test('continues when another box appears while the selected slot empties', async () => {
  let slots = [
    {
      slot: 11,
      item: 3062,
      count: 1,
      name: 'Strange box',
      options: [{ label: 'Open', number: 1 }],
    },
  ];
  let presses = 0;
  const components = [
    { id: 1, type: 6, object: 3063 },
    { id: 2, type: 6, object: 3071 },
    { id: 3, type: 6, object: 3079 },
    { id: 4, type: 4, text: 'What colour is the Triangle?' },
    ...[0, 1, 2].map((i) => ({ id: 10 + i, type: 5, buttonType: 1, x: i * 20 })),
    ...['Red', 'Blue', 'Yellow'].map((text, i) => ({ id: 20 + i, type: 4, text, x: i * 20 })),
  ];
  const actor = {
    inventory: () => ({ names: 'ready', backpack: { status: 'known', slots } }),
    mainInterface: () => ({
      status: 'known',
      main: { id: 6554, revision: 1, complete: true, components },
    }),
    pressMainButton: async () => {
      presses++;
      slots = presses === 1 ? [{ ...slots[0], slot: 0 }] : [];
      return { status: 'completed' };
    },
  };
  const result = await run(actor, signal());
  assert.equal(presses, 2);
  assert.match(result.message, /No Strange box/);
});
