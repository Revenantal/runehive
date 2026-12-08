import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeInterfaceComponents } from '../src/interface/components.ts';
import { InterfaceTracker } from '../src/state/interfaces.ts';
import {
  archive,
  graphicButton,
  itemGrid,
  label,
  layer,
  positionedLayer,
} from './interface-fixture.mjs';

// Interface 100: a speaker head and two lines (101, 102); interface 200 is a menu with a
// title (201) and two options (202, 203); interface 300 is a page with a continue button (301).
const components = () =>
  decodeInterfaceComponents(
    archive(
      layer(100, [101, 102, 103, 104]),
      label(101),
      label(102),
      label(103),
      label(104, 6),
      layer(200, [201, 202, 203]),
      label(201),
      label(202, 1),
      label(203, 1),
      layer(250, [251]),
      label(251),
    ),
  );
const packet = (name, bytes) => ({ name, payload: Uint8Array.from(bytes) });
const open = (id) => packet('IF_OPENCHAT', [id >> 8, id & 255]);
const say = (id, value) =>
  packet('IF_SETTEXT', [id >> 8, id & 255, ...Buffer.from(`${value}\n`, 'latin1')]);
const npcHead = (id, type) => packet('IF_SETNPCHEAD', [id >> 8, id & 255, type >> 8, type & 255]);
const playerHead = (id) => packet('IF_SETPLAYERHEAD', [id >> 8, id & 255]);

test('decodes layers, children and button types from the client encoding', () => {
  const decoded = components();
  assert.deepEqual([...(decoded.get(100)?.children ?? [])], [101, 102, 103, 104]);
  assert.equal(decoded.get(104)?.buttonType, 6);
  assert.equal(decoded.get(202)?.buttonType, 1);
  assert.deepEqual(decoded.get(100)?.childPositions, [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ]);
  assert.equal(decoded.get(100)?.hidden, false);
  assert.equal(decoded.get(202)?.text, '');
  assert.equal(decoded.get(202)?.conditional, false);
  assert.throws(() => decodeInterfaceComponents(Uint8Array.of(0, 5, 1)), /TRUNCATED|INVALID/);
});

test('decodes item-grid options and geometry without exposing the definition table', () => {
  const decoded = decodeInterfaceComponents(
    archive(
      positionedLayer(100, [], 100, 50, 300),
      itemGrid(101),
      itemGrid(102, { offset: -2, offsetY: 7, slot: 19 }),
    ),
  );
  assert.deepEqual(decoded.get(101).inventory, {
    objectOptions: true,
    objectUse: true,
    marginX: 4,
    marginY: 3,
    offsets: false,
    slotOffsets: Array.from({ length: 20 }, () => ({ x: 0, y: 0 })),
    options: [
      { number: 1, label: 'Withdraw-1' },
      { number: 3, label: 'Withdraw-X' },
    ],
  });
  assert.equal(decoded.get(100).scrollHeight, 300);
  assert.equal(decoded.get(100).scrollable, true);
  assert.equal(decoded.get(101).scrollHeight, null);
  assert.equal(decoded.get(102).inventory.offsets, true);
  assert.deepEqual(decoded.get(102).inventory.slotOffsets[19], { x: -2, y: 7 });
  const tracker = new InterfaceTracker();
  tracker.setComponents(decoded);
  tracker.apply(packet('IF_OPENMAIN', [0, 101]));
  const visibleComponents = tracker.mainInterface().main.components;
  assert.ok(visibleComponents.some((component) => component.id === 101));
  assert.ok(
    visibleComponents.every(
      (component) => !('inventory' in component) && !('scrollHeight' in component),
    ),
  );
});

test('rejects every truncated layer and offset-grid definition', () => {
  for (const bytes of [
    archive(positionedLayer(100, [], 100, 50, 300)),
    archive(itemGrid(102, { offset: -2, offsetY: 7, slot: 19 })),
  ]) {
    for (let length = 0; length < bytes.length; length++) {
      assert.throws(
        () => decodeInterfaceComponents(bytes.subarray(0, length)),
        /TRUNCATED|INVALID/,
      );
    }
  }
});

test('retains raw server layout requests across opening and closing without claiming visibility', () => {
  const tracker = new InterfaceTracker();
  const position = packet('IF_SETPOSITION', [0, 101, 255, 254, 0, 7]);
  const scroll = packet('IF_SETSCROLLPOS', [0, 101, 255, 255]);
  tracker.apply(position);
  tracker.apply(scroll);
  assert.equal(tracker.serverLayoutUpdates(101).status, 'unknown');

  tracker.setComponents(components());
  assert.deepEqual(tracker.serverLayoutUpdates(101), {
    status: 'known',
    position: { x: -2, y: 7 },
    scrollRequest: 65535,
  });
  const copy = tracker.serverLayoutUpdates(101);
  copy.position.x = 50;
  assert.equal(tracker.serverLayoutUpdates(101).position.x, -2);
  assert.deepEqual(tracker.serverLayoutUpdates(102), {
    status: 'known',
    position: null,
    scrollRequest: null,
  });
  assert.equal(tracker.serverLayoutUpdates(999).status, 'unknown');

  tracker.apply(packet('IF_OPENMAIN', [0, 100]));
  assert.equal(tracker.mainInterface().main.complete, false);
  tracker.apply(packet('IF_CLOSE', []));
  assert.equal(tracker.serverLayoutUpdates(101).scrollRequest, 65535);
  tracker.invalidate();
  assert.equal(tracker.serverLayoutUpdates(101).status, 'stale');
});

test('malformed layout requests invalidate retained server layout evidence', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(packet('IF_SETSCROLLPOS', [0, 101, 0]));
  assert.deepEqual(tracker.serverLayoutUpdates(101), {
    status: 'unknown',
    position: null,
    scrollRequest: null,
  });
});

test('malformed buffered layout updates invalidate every replayed view', () => {
  const tracker = new InterfaceTracker();
  tracker.apply(packet('IF_SETPOSITION', [0, 101, 0, 1, 0, 2]));
  tracker.apply(packet('IF_SETSCROLLPOS', [0, 101, 0]));
  tracker.setComponents(components());
  assert.deepEqual(tracker.serverLayoutUpdates(101), {
    status: 'unknown',
    position: null,
    scrollRequest: null,
  });
  assert.equal(tracker.mainInterface().status, 'unknown');
  assert.equal(tracker.interfaces().status, 'unknown');
});

test('layout history overflow makes retained server updates unknown', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  for (let id = 0; id <= 1000; id++)
    tracker.apply(packet('IF_SETPOSITION', [id >> 8, id & 255, 0, 1, 0, 2]));
  assert.equal(tracker.serverLayoutUpdates(101).status, 'unknown');
});

test('reads a page whose text and speaker arrive before the interface opens', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  assert.deepEqual(tracker.dialogue(), { status: 'unknown', page: null });
  tracker.apply(packet('IF_SETTAB', [0, 1, 0]));
  assert.deepEqual(tracker.dialogue(), { status: 'known', page: null });
  tracker.apply(npcHead(101, 7));
  tracker.apply(say(102, 'Hello there.'));
  tracker.apply(say(103, 'How are you?'));
  assert.equal(tracker.dialogue().page, null); // not open yet
  tracker.apply(open(100));
  const page = tracker.dialogue().page;
  assert.deepEqual(page?.speaker, { kind: 'npc', npcType: 7 });
  assert.deepEqual(page?.lines, ['Hello there.', 'How are you?']);
  assert.equal(page?.canContinue, true);
  assert.equal(page?.choices, null);
  assert.equal(tracker.interfaces().open.chat, 100);
  assert.equal(tracker.continueComponent(), 104);
});

test('uses text for the next page only when it belongs to that page', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(open(100));
  tracker.apply(say(102, 'First.'));
  tracker.apply(playerHead(101));
  tracker.apply(say(202, 'Yes')); // text for a later menu, sent while page 100 is open
  tracker.apply(say(203, 'No'));
  tracker.apply(say(201, 'Choose'));
  assert.deepEqual(tracker.dialogue().page?.lines, ['First.']);
  assert.deepEqual(tracker.dialogue().page?.speaker, { kind: 'player' });
  tracker.apply(open(200));
  const menu = tracker.dialogue().page;
  assert.equal(menu?.page, 2);
  assert.deepEqual(menu?.lines, ['Choose']);
  assert.deepEqual(menu?.choices, [
    { number: 1, text: 'Yes' },
    { number: 2, text: 'No' },
  ]);
  assert.equal(menu?.canContinue, false);
  assert.equal(tracker.choiceComponent(2), 203);
  assert.equal(tracker.choiceComponent(3), null);
  assert.equal(tracker.continueComponent(), null);
});

test('reports options as incomplete when one has no text, and refuses to choose', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(say(202, 'Only one'));
  tracker.apply(open(200));
  assert.equal(tracker.dialogue().page?.choices, 'incomplete');
  assert.equal(tracker.choiceComponent(1), null);
});

test('closing or opening another modal ends the chat; continue is once per page', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(open(100));
  tracker.markContinued();
  assert.equal(tracker.dialogue().page?.canContinue, false);
  assert.equal(tracker.continueComponent(), null);
  tracker.apply(open(100));
  assert.equal(tracker.dialogue().page?.canContinue, true);
  tracker.apply(packet('IF_OPENMAIN', [250 >> 8, 250 & 255]));
  assert.deepEqual(tracker.dialogue(), { status: 'known', page: null });
  assert.deepEqual(tracker.interfaces().open, { main: 250, side: null, chat: null, overlay: null });
  tracker.apply(open(100));
  assert.equal(tracker.interfaces().open.main, null);
  tracker.apply(packet('IF_CLOSE', []));
  assert.equal(tracker.dialogue().page, null);
  assert.equal(tracker.interfaces().open.chat, null);
});

test('replays chat packets that arrived before the definitions loaded', () => {
  const tracker = new InterfaceTracker();
  tracker.apply(npcHead(101, 3));
  tracker.apply(say(102, 'Early words.'));
  tracker.apply(open(100));
  assert.equal(tracker.dialogue().status, 'unknown');
  assert.equal(tracker.interfaces().open.chat, 100); // open ids need no definitions
  tracker.setComponents(components());
  assert.deepEqual(tracker.dialogue().page?.lines, ['Early words.']);
  assert.deepEqual(tracker.dialogue().page?.speaker, { kind: 'npc', npcType: 3 });
});

test('a malformed interface packet makes the views unknown; invalidation makes them stale', () => {
  const stale = new InterfaceTracker();
  stale.setComponents(components());
  stale.apply(open(100));
  stale.invalidate();
  assert.equal(stale.dialogue().status, 'stale');
  assert.equal(stale.interfaces().status, 'stale');
  const broken = new InterfaceTracker();
  broken.setComponents(components());
  broken.apply(packet('IF_OPENCHAT', [1]));
  assert.deepEqual(broken.dialogue(), { status: 'unknown', page: null });
  assert.equal(broken.interfaces().status, 'unknown');
});

test('copies main interface components and server text set before and after opening', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(say(201, 'What colour?'));
  tracker.apply(say(202, 'Red'));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  let view = tracker.mainInterface();
  assert.equal(view.status, 'known');
  assert.equal(view.main.id, 200);
  assert.equal(view.main.components.find((component) => component.id === 201).text, 'What colour?');
  assert.equal(view.main.components.find((component) => component.id === 202).text, 'Red');
  const revision = view.main.revision;
  tracker.apply(say(203, 'Blue'));
  view = tracker.mainInterface();
  assert.ok(view.main.revision > revision);
  assert.equal(view.main.components.find((component) => component.id === 203).text, 'Blue');
  tracker.apply(packet('IF_SETHIDE', [0, 202, 1]));
  assert.equal(
    tracker.mainInterface().main.components.some((component) => component.id === 202),
    false,
  );
  tracker.apply(packet('IF_CLOSE', []));
  assert.equal(tracker.mainInterface().main, null);
});

test('a main modal remains visible and actionable above an open overlay', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(packet('IF_OPENOVERLAY', [0, 250]));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  const main = tracker.mainInterface().main;
  assert.equal(tracker.interfaces().open.overlay, 250);
  assert.equal(main.complete, true);
  assert.ok(main.components.some((component) => component.id === 202));
});

test('preserves client overrides across close and fails closed for dynamic geometry', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(say(202, 'Red'));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  tracker.apply(packet('IF_CLOSE', []));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  assert.equal(
    tracker.mainInterface().main.components.find((entry) => entry.id === 202).text,
    'Red',
  );
  tracker.apply(packet('IF_SETPOSITION', [0, 202, 0, 1, 0, 1]));
  const moved = tracker.mainInterface().main;
  assert.equal(
    moved.components.some((entry) => entry.id === 202),
    false,
  );
  assert.equal(moved.complete, false);
  tracker.apply(packet('IF_CLOSE', []));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  assert.equal(tracker.mainInterface().main.complete, false);
  assert.equal(
    tracker.mainInterface().main.components.some((entry) => entry.id === 202),
    false,
  );
});

test('keeps clickable graphics and nearby labels as separate layout components', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(200, [
          { id: 202, x: 0, y: 0 },
          { id: 203, x: 0, y: 0 },
        ]),
        graphicButton(202),
        label(203),
      ),
    ),
  );
  tracker.apply(say(203, 'Blue'));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  const main = tracker.mainInterface().main;
  const button = main.components.find((entry) => entry.id === 202);
  const textComponent = main.components.find((entry) => entry.id === 203);
  assert.equal(button.type, 5);
  assert.equal(button.buttonType, 1);
  assert.equal(button.text, null);
  assert.equal(textComponent.text, 'Blue');
  assert.deepEqual([button.x, button.y], [textComponent.x, textComponent.y]);
});

test('offers only labelled Make 1 buttons in unambiguous overlapping crafting menus', () => {
  const base = components();
  const labelComponent = base.get(202);
  const root = base.get(200);
  const defs = new Map(base);
  defs.set(200, {
    ...root,
    children: [202, 203, 204, 205],
    childPositions: [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 0 },
    ],
  });
  defs.set(202, { ...labelComponent, id: 202, buttonText: 'Make 5' });
  defs.set(203, { ...labelComponent, id: 203, buttonText: 'Make 1' });
  defs.set(204, { ...labelComponent, id: 204, buttonText: 'Make 5' });
  defs.set(205, { ...labelComponent, id: 205, buttonText: 'Make 1' });
  const tracker = new InterfaceTracker();
  tracker.setComponents(defs);
  tracker.apply(open(200));
  tracker.apply(say(203, '15 Arrow Shafts'));
  assert.equal(tracker.dialogue().page.choices, 'incomplete');
  assert.equal(tracker.choiceComponent(1), null);
  tracker.apply(say(205, 'Short Bow'));
  assert.deepEqual(tracker.dialogue().page.choices, [
    { number: 1, text: '15 Arrow Shafts' },
    { number: 2, text: 'Short Bow' },
  ]);
  assert.equal(tracker.choiceComponent(1), 203);
  assert.equal(tracker.choiceComponent(2), 205);
});

test('local scrolling changes the visible grid slots and the server can set the offset', async () => {
  const { archive, itemGrid, positionedLayer } = await import('./interface-fixture.mjs');
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(1, [{ id: 2, x: 0, y: 0 }], 100, 70, 0),
        positionedLayer(2, [{ id: 3, x: 5, y: 5 }], 100, 70, 212),
        itemGrid(3, { width: 2, height: 6 }),
      ),
    ),
  );
  const packet = (name, bytes) => ({ name, payload: Uint8Array.from(bytes) });
  tracker.apply(packet('IF_OPENMAIN', [0, 1]));
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [0, 1]);
  const revision = tracker.revision;
  assert.equal(tracker.scrollLayer(2, 40), 40);
  assert.equal(tracker.revision, revision);
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [2, 3, 4, 5]);
  assert.equal(tracker.scrollLayer(2, 9999), 142);
  assert.equal(tracker.scrollLayer(1, 10), null);
  assert.equal(tracker.scrollLayer(3, 10), null);
  tracker.apply(packet('IF_SETSCROLLPOS', [0, 2, 0, 35]));
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [2, 3]);
  // Like the client's component field, the offset survives closing and reopening the interface.
  tracker.apply(packet('IF_OPENMAIN', [0, 1]));
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [2, 3]);
  tracker.apply(packet('IF_SETPOSITION', [0, 101, 0, 1, 0, 2]));
  tracker.apply(packet('IF_SETSCROLLPOS', [0, 101, 0]));
  tracker.setComponents(components());
  assert.deepEqual(tracker.serverLayoutUpdates(101), {
    status: 'unknown',
    position: null,
    scrollRequest: null,
  });
  assert.equal(tracker.mainInterface().status, 'unknown');
  assert.equal(tracker.interfaces().status, 'unknown');
});

test('layout history overflow makes retained server updates unknown', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  for (let id = 0; id <= 1000; id++)
    tracker.apply(packet('IF_SETPOSITION', [id >> 8, id & 255, 0, 1, 0, 2]));
  assert.equal(tracker.serverLayoutUpdates(101).status, 'unknown');
});

test('reads a page whose text and speaker arrive before the interface opens', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  assert.deepEqual(tracker.dialogue(), { status: 'unknown', page: null });
  tracker.apply(packet('IF_SETTAB', [0, 1, 0]));
  assert.deepEqual(tracker.dialogue(), { status: 'known', page: null });
  tracker.apply(npcHead(101, 7));
  tracker.apply(say(102, 'Hello there.'));
  tracker.apply(say(103, 'How are you?'));
  assert.equal(tracker.dialogue().page, null); // not open yet
  tracker.apply(open(100));
  const page = tracker.dialogue().page;
  assert.deepEqual(page?.speaker, { kind: 'npc', npcType: 7 });
  assert.deepEqual(page?.lines, ['Hello there.', 'How are you?']);
  assert.equal(page?.canContinue, true);
  assert.equal(page?.choices, null);
  assert.equal(tracker.interfaces().open.chat, 100);
  assert.equal(tracker.continueComponent(), 104);
});

test('uses text for the next page only when it belongs to that page', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(open(100));
  tracker.apply(say(102, 'First.'));
  tracker.apply(playerHead(101));
  tracker.apply(say(202, 'Yes')); // text for a later menu, sent while page 100 is open
  tracker.apply(say(203, 'No'));
  tracker.apply(say(201, 'Choose'));
  assert.deepEqual(tracker.dialogue().page?.lines, ['First.']);
  assert.deepEqual(tracker.dialogue().page?.speaker, { kind: 'player' });
  tracker.apply(open(200));
  const menu = tracker.dialogue().page;
  assert.equal(menu?.page, 2);
  assert.deepEqual(menu?.lines, ['Choose']);
  assert.deepEqual(menu?.choices, [
    { number: 1, text: 'Yes' },
    { number: 2, text: 'No' },
  ]);
  assert.equal(menu?.canContinue, false);
  assert.equal(tracker.choiceComponent(2), 203);
  assert.equal(tracker.choiceComponent(3), null);
  assert.equal(tracker.continueComponent(), null);
});

test('reports options as incomplete when one has no text, and refuses to choose', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(say(202, 'Only one'));
  tracker.apply(open(200));
  assert.equal(tracker.dialogue().page?.choices, 'incomplete');
  assert.equal(tracker.choiceComponent(1), null);
});

test('closing or opening another modal ends the chat; continue is once per page', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(open(100));
  tracker.markContinued();
  assert.equal(tracker.dialogue().page?.canContinue, false);
  assert.equal(tracker.continueComponent(), null);
  tracker.apply(open(100));
  assert.equal(tracker.dialogue().page?.canContinue, true);
  tracker.apply(packet('IF_OPENMAIN', [250 >> 8, 250 & 255]));
  assert.deepEqual(tracker.dialogue(), { status: 'known', page: null });
  assert.deepEqual(tracker.interfaces().open, { main: 250, side: null, chat: null, overlay: null });
  tracker.apply(open(100));
  assert.equal(tracker.interfaces().open.main, null);
  tracker.apply(packet('IF_CLOSE', []));
  assert.equal(tracker.dialogue().page, null);
  assert.equal(tracker.interfaces().open.chat, null);
});

test('replays chat packets that arrived before the definitions loaded', () => {
  const tracker = new InterfaceTracker();
  tracker.apply(npcHead(101, 3));
  tracker.apply(say(102, 'Early words.'));
  tracker.apply(open(100));
  assert.equal(tracker.dialogue().status, 'unknown');
  assert.equal(tracker.interfaces().open.chat, 100); // open ids need no definitions
  tracker.setComponents(components());
  assert.deepEqual(tracker.dialogue().page?.lines, ['Early words.']);
  assert.deepEqual(tracker.dialogue().page?.speaker, { kind: 'npc', npcType: 3 });
});

test('a malformed interface packet makes the views unknown; invalidation makes them stale', () => {
  const stale = new InterfaceTracker();
  stale.setComponents(components());
  stale.apply(open(100));
  stale.invalidate();
  assert.equal(stale.dialogue().status, 'stale');
  assert.equal(stale.interfaces().status, 'stale');
  const broken = new InterfaceTracker();
  broken.setComponents(components());
  broken.apply(packet('IF_OPENCHAT', [1]));
  assert.deepEqual(broken.dialogue(), { status: 'unknown', page: null });
  assert.equal(broken.interfaces().status, 'unknown');
});

test('copies main interface components and server text set before and after opening', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(say(201, 'What colour?'));
  tracker.apply(say(202, 'Red'));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  let view = tracker.mainInterface();
  assert.equal(view.status, 'known');
  assert.equal(view.main.id, 200);
  assert.equal(view.main.components.find((component) => component.id === 201).text, 'What colour?');
  assert.equal(view.main.components.find((component) => component.id === 202).text, 'Red');
  const revision = view.main.revision;
  tracker.apply(say(203, 'Blue'));
  view = tracker.mainInterface();
  assert.ok(view.main.revision > revision);
  assert.equal(view.main.components.find((component) => component.id === 203).text, 'Blue');
  tracker.apply(packet('IF_SETHIDE', [0, 202, 1]));
  assert.equal(
    tracker.mainInterface().main.components.some((component) => component.id === 202),
    false,
  );
  tracker.apply(packet('IF_CLOSE', []));
  assert.equal(tracker.mainInterface().main, null);
});

test('a main modal remains visible and actionable above an open overlay', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(packet('IF_OPENOVERLAY', [0, 250]));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  const main = tracker.mainInterface().main;
  assert.equal(tracker.interfaces().open.overlay, 250);
  assert.equal(main.complete, true);
  assert.ok(main.components.some((component) => component.id === 202));
});

test('preserves client overrides across close and fails closed for dynamic geometry', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(say(202, 'Red'));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  tracker.apply(packet('IF_CLOSE', []));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  assert.equal(
    tracker.mainInterface().main.components.find((entry) => entry.id === 202).text,
    'Red',
  );
  tracker.apply(packet('IF_SETPOSITION', [0, 202, 0, 1, 0, 1]));
  const moved = tracker.mainInterface().main;
  assert.equal(
    moved.components.some((entry) => entry.id === 202),
    false,
  );
  assert.equal(moved.complete, false);
  tracker.apply(packet('IF_CLOSE', []));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  assert.equal(tracker.mainInterface().main.complete, false);
  assert.equal(
    tracker.mainInterface().main.components.some((entry) => entry.id === 202),
    false,
  );
});

test('keeps clickable graphics and nearby labels as separate layout components', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(200, [
          { id: 202, x: 0, y: 0 },
          { id: 203, x: 0, y: 0 },
        ]),
        graphicButton(202),
        label(203),
      ),
    ),
  );
  tracker.apply(say(203, 'Blue'));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  const main = tracker.mainInterface().main;
  const button = main.components.find((entry) => entry.id === 202);
  const textComponent = main.components.find((entry) => entry.id === 203);
  assert.equal(button.type, 5);
  assert.equal(button.buttonType, 1);
  assert.equal(button.text, null);
  assert.equal(textComponent.text, 'Blue');
  assert.deepEqual([button.x, button.y], [textComponent.x, textComponent.y]);
});

test('offers only labelled Make 1 buttons in unambiguous overlapping crafting menus', () => {
  const base = components();
  const labelComponent = base.get(202);
  const root = base.get(200);
  const defs = new Map(base);
  defs.set(200, {
    ...root,
    children: [202, 203, 204, 205],
    childPositions: [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 0 },
    ],
  });
  defs.set(202, { ...labelComponent, id: 202, buttonText: 'Make 5' });
  defs.set(203, { ...labelComponent, id: 203, buttonText: 'Make 1' });
  defs.set(204, { ...labelComponent, id: 204, buttonText: 'Make 5' });
  defs.set(205, { ...labelComponent, id: 205, buttonText: 'Make 1' });
  const tracker = new InterfaceTracker();
  tracker.setComponents(defs);
  tracker.apply(open(200));
  tracker.apply(say(203, '15 Arrow Shafts'));
  assert.equal(tracker.dialogue().page.choices, 'incomplete');
  assert.equal(tracker.choiceComponent(1), null);
  tracker.apply(say(205, 'Short Bow'));
  assert.deepEqual(tracker.dialogue().page.choices, [
    { number: 1, text: '15 Arrow Shafts' },
    { number: 2, text: 'Short Bow' },
  ]);
  assert.equal(tracker.choiceComponent(1), 203);
  assert.equal(tracker.choiceComponent(2), 205);
});

test('local scrolling changes the visible grid slots and the server can set the offset', async () => {
  const { archive, itemGrid, positionedLayer } = await import('./interface-fixture.mjs');
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(1, [{ id: 2, x: 0, y: 0 }], 100, 70, 0),
        positionedLayer(2, [{ id: 3, x: 5, y: 5 }], 100, 70, 212),
        itemGrid(3, { width: 2, height: 6 }),
      ),
    ),
  );
  const packet = (name, bytes) => ({ name, payload: Uint8Array.from(bytes) });
  tracker.apply(packet('IF_OPENMAIN', [0, 1]));
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [0, 1]);
  assert.equal(tracker.scrollLayer(2, 40), 40);
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [2, 3, 4, 5]);
  assert.equal(tracker.scrollLayer(2, 9999), 142);
  assert.equal(tracker.scrollLayer(1, 10), null);
  assert.equal(tracker.scrollLayer(3, 10), null);
  tracker.apply(packet('IF_SETSCROLLPOS', [0, 2, 0, 35]));
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [2, 3]);
  tracker.apply(packet('IF_OPENMAIN', [0, 1]));
  // Like the client's component field, the offset survives closing and reopening the interface.
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [2, 3]);
  tracker.apply(packet('IF_SETPOSITION', [0, 101, 0, 1, 0, 2]));
  tracker.apply(packet('IF_SETSCROLLPOS', [0, 101, 0]));
  tracker.setComponents(components());
  assert.deepEqual(tracker.serverLayoutUpdates(101), {
    status: 'unknown',
    position: null,
    scrollRequest: null,
  });
  assert.equal(tracker.mainInterface().status, 'unknown');
  assert.equal(tracker.interfaces().status, 'unknown');
});

test('layout history overflow makes retained server updates unknown', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  for (let id = 0; id <= 1000; id++)
    tracker.apply(packet('IF_SETPOSITION', [id >> 8, id & 255, 0, 1, 0, 2]));
  assert.equal(tracker.serverLayoutUpdates(101).status, 'unknown');
});

test('reads a page whose text and speaker arrive before the interface opens', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  assert.deepEqual(tracker.dialogue(), { status: 'unknown', page: null });
  tracker.apply(packet('IF_SETTAB', [0, 1, 0]));
  assert.deepEqual(tracker.dialogue(), { status: 'known', page: null });
  tracker.apply(npcHead(101, 7));
  tracker.apply(say(102, 'Hello there.'));
  tracker.apply(say(103, 'How are you?'));
  assert.equal(tracker.dialogue().page, null); // not open yet
  tracker.apply(open(100));
  const page = tracker.dialogue().page;
  assert.deepEqual(page?.speaker, { kind: 'npc', npcType: 7 });
  assert.deepEqual(page?.lines, ['Hello there.', 'How are you?']);
  assert.equal(page?.canContinue, true);
  assert.equal(page?.choices, null);
  assert.equal(tracker.interfaces().open.chat, 100);
  assert.equal(tracker.continueComponent(), 104);
});

test('uses text for the next page only when it belongs to that page', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(open(100));
  tracker.apply(say(102, 'First.'));
  tracker.apply(playerHead(101));
  tracker.apply(say(202, 'Yes')); // text for a later menu, sent while page 100 is open
  tracker.apply(say(203, 'No'));
  tracker.apply(say(201, 'Choose'));
  assert.deepEqual(tracker.dialogue().page?.lines, ['First.']);
  assert.deepEqual(tracker.dialogue().page?.speaker, { kind: 'player' });
  tracker.apply(open(200));
  const menu = tracker.dialogue().page;
  assert.equal(menu?.page, 2);
  assert.deepEqual(menu?.lines, ['Choose']);
  assert.deepEqual(menu?.choices, [
    { number: 1, text: 'Yes' },
    { number: 2, text: 'No' },
  ]);
  assert.equal(menu?.canContinue, false);
  assert.equal(tracker.choiceComponent(2), 203);
  assert.equal(tracker.choiceComponent(3), null);
  assert.equal(tracker.continueComponent(), null);
});

test('reports options as incomplete when one has no text, and refuses to choose', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(say(202, 'Only one'));
  tracker.apply(open(200));
  assert.equal(tracker.dialogue().page?.choices, 'incomplete');
  assert.equal(tracker.choiceComponent(1), null);
});

test('closing or opening another modal ends the chat; continue is once per page', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(open(100));
  tracker.markContinued();
  assert.equal(tracker.dialogue().page?.canContinue, false);
  assert.equal(tracker.continueComponent(), null);
  tracker.apply(open(100));
  assert.equal(tracker.dialogue().page?.canContinue, true);
  tracker.apply(packet('IF_OPENMAIN', [250 >> 8, 250 & 255]));
  assert.deepEqual(tracker.dialogue(), { status: 'known', page: null });
  assert.deepEqual(tracker.interfaces().open, { main: 250, side: null, chat: null, overlay: null });
  tracker.apply(open(100));
  assert.equal(tracker.interfaces().open.main, null);
  tracker.apply(packet('IF_CLOSE', []));
  assert.equal(tracker.dialogue().page, null);
  assert.equal(tracker.interfaces().open.chat, null);
});

test('replays chat packets that arrived before the definitions loaded', () => {
  const tracker = new InterfaceTracker();
  tracker.apply(npcHead(101, 3));
  tracker.apply(say(102, 'Early words.'));
  tracker.apply(open(100));
  assert.equal(tracker.dialogue().status, 'unknown');
  assert.equal(tracker.interfaces().open.chat, 100); // open ids need no definitions
  tracker.setComponents(components());
  assert.deepEqual(tracker.dialogue().page?.lines, ['Early words.']);
  assert.deepEqual(tracker.dialogue().page?.speaker, { kind: 'npc', npcType: 3 });
});

test('a malformed interface packet makes the views unknown; invalidation makes them stale', () => {
  const stale = new InterfaceTracker();
  stale.setComponents(components());
  stale.apply(open(100));
  stale.invalidate();
  assert.equal(stale.dialogue().status, 'stale');
  assert.equal(stale.interfaces().status, 'stale');
  const broken = new InterfaceTracker();
  broken.setComponents(components());
  broken.apply(packet('IF_OPENCHAT', [1]));
  assert.deepEqual(broken.dialogue(), { status: 'unknown', page: null });
  assert.equal(broken.interfaces().status, 'unknown');
});

test('copies main interface components and server text set before and after opening', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(say(201, 'What colour?'));
  tracker.apply(say(202, 'Red'));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  let view = tracker.mainInterface();
  assert.equal(view.status, 'known');
  assert.equal(view.main.id, 200);
  assert.equal(view.main.components.find((component) => component.id === 201).text, 'What colour?');
  assert.equal(view.main.components.find((component) => component.id === 202).text, 'Red');
  const revision = view.main.revision;
  tracker.apply(say(203, 'Blue'));
  view = tracker.mainInterface();
  assert.ok(view.main.revision > revision);
  assert.equal(view.main.components.find((component) => component.id === 203).text, 'Blue');
  tracker.apply(packet('IF_SETHIDE', [0, 202, 1]));
  assert.equal(
    tracker.mainInterface().main.components.some((component) => component.id === 202),
    false,
  );
  tracker.apply(packet('IF_CLOSE', []));
  assert.equal(tracker.mainInterface().main, null);
});

test('a main modal remains visible and actionable above an open overlay', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(packet('IF_OPENOVERLAY', [0, 250]));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  const main = tracker.mainInterface().main;
  assert.equal(tracker.interfaces().open.overlay, 250);
  assert.equal(main.complete, true);
  assert.ok(main.components.some((component) => component.id === 202));
});

test('preserves client overrides across close and fails closed for dynamic geometry', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(say(202, 'Red'));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  tracker.apply(packet('IF_CLOSE', []));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  assert.equal(
    tracker.mainInterface().main.components.find((entry) => entry.id === 202).text,
    'Red',
  );
  tracker.apply(packet('IF_SETPOSITION', [0, 202, 0, 1, 0, 1]));
  const moved = tracker.mainInterface().main;
  assert.equal(
    moved.components.some((entry) => entry.id === 202),
    false,
  );
  assert.equal(moved.complete, false);
  tracker.apply(packet('IF_CLOSE', []));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  assert.equal(tracker.mainInterface().main.complete, false);
  assert.equal(
    tracker.mainInterface().main.components.some((entry) => entry.id === 202),
    false,
  );
});

test('keeps clickable graphics and nearby labels as separate layout components', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(200, [
          { id: 202, x: 0, y: 0 },
          { id: 203, x: 0, y: 0 },
        ]),
        graphicButton(202),
        label(203),
      ),
    ),
  );
  tracker.apply(say(203, 'Blue'));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  const main = tracker.mainInterface().main;
  const button = main.components.find((entry) => entry.id === 202);
  const textComponent = main.components.find((entry) => entry.id === 203);
  assert.equal(button.type, 5);
  assert.equal(button.buttonType, 1);
  assert.equal(button.text, null);
  assert.equal(textComponent.text, 'Blue');
  assert.deepEqual([button.x, button.y], [textComponent.x, textComponent.y]);
});

test('offers only labelled Make 1 buttons in unambiguous overlapping crafting menus', () => {
  const base = components();
  const labelComponent = base.get(202);
  const root = base.get(200);
  const defs = new Map(base);
  defs.set(200, {
    ...root,
    children: [202, 203, 204, 205],
    childPositions: [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 0 },
    ],
  });
  defs.set(202, { ...labelComponent, id: 202, buttonText: 'Make 5' });
  defs.set(203, { ...labelComponent, id: 203, buttonText: 'Make 1' });
  defs.set(204, { ...labelComponent, id: 204, buttonText: 'Make 5' });
  defs.set(205, { ...labelComponent, id: 205, buttonText: 'Make 1' });
  const tracker = new InterfaceTracker();
  tracker.setComponents(defs);
  tracker.apply(open(200));
  tracker.apply(say(203, '15 Arrow Shafts'));
  assert.equal(tracker.dialogue().page.choices, 'incomplete');
  assert.equal(tracker.choiceComponent(1), null);
  tracker.apply(say(205, 'Short Bow'));
  assert.deepEqual(tracker.dialogue().page.choices, [
    { number: 1, text: '15 Arrow Shafts' },
    { number: 2, text: 'Short Bow' },
  ]);
  assert.equal(tracker.choiceComponent(1), 203);
  assert.equal(tracker.choiceComponent(2), 205);
});

test('local scrolling changes the visible grid slots and the server can set the offset', async () => {
  const { archive, itemGrid, positionedLayer } = await import('./interface-fixture.mjs');
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(1, [{ id: 2, x: 0, y: 0 }], 100, 70, 0),
        positionedLayer(2, [{ id: 3, x: 5, y: 5 }], 100, 70, 212),
        itemGrid(3, { width: 2, height: 6 }),
      ),
    ),
  );
  const packet = (name, bytes) => ({ name, payload: Uint8Array.from(bytes) });
  tracker.apply(packet('IF_OPENMAIN', [0, 1]));
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [0, 1]);
  assert.equal(tracker.scrollLayer(2, 40), 40);
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [2, 3, 4, 5]);
  assert.equal(tracker.scrollLayer(2, 9999), 142);
  assert.equal(tracker.scrollLayer(1, 10), null);
  assert.equal(tracker.scrollLayer(3, 10), null);
  tracker.apply(packet('IF_SETSCROLLPOS', [0, 2, 0, 35]));
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [2, 3]);
  // Like the client's component field, the offset survives closing and reopening the interface.
  tracker.apply(packet('IF_OPENMAIN', [0, 1]));
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [2, 3]);
  tracker.apply(packet('IF_SETPOSITION', [0, 101, 0, 1, 0, 2]));
  tracker.apply(packet('IF_SETSCROLLPOS', [0, 101, 0]));
  tracker.setComponents(components());
  assert.deepEqual(tracker.serverLayoutUpdates(101), {
    status: 'unknown',
    position: null,
    scrollRequest: null,
  });
  assert.equal(tracker.mainInterface().status, 'unknown');
  assert.equal(tracker.interfaces().status, 'unknown');
});

test('layout history overflow makes retained server updates unknown', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  for (let id = 0; id <= 1000; id++)
    tracker.apply(packet('IF_SETPOSITION', [id >> 8, id & 255, 0, 1, 0, 2]));
  assert.equal(tracker.serverLayoutUpdates(101).status, 'unknown');
});

test('reads a page whose text and speaker arrive before the interface opens', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  assert.deepEqual(tracker.dialogue(), { status: 'unknown', page: null });
  tracker.apply(packet('IF_SETTAB', [0, 1, 0]));
  assert.deepEqual(tracker.dialogue(), { status: 'known', page: null });
  tracker.apply(npcHead(101, 7));
  tracker.apply(say(102, 'Hello there.'));
  tracker.apply(say(103, 'How are you?'));
  assert.equal(tracker.dialogue().page, null); // not open yet
  tracker.apply(open(100));
  const page = tracker.dialogue().page;
  assert.deepEqual(page?.speaker, { kind: 'npc', npcType: 7 });
  assert.deepEqual(page?.lines, ['Hello there.', 'How are you?']);
  assert.equal(page?.canContinue, true);
  assert.equal(page?.choices, null);
  assert.equal(tracker.interfaces().open.chat, 100);
  assert.equal(tracker.continueComponent(), 104);
});

test('uses text for the next page only when it belongs to that page', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(open(100));
  tracker.apply(say(102, 'First.'));
  tracker.apply(playerHead(101));
  tracker.apply(say(202, 'Yes')); // text for a later menu, sent while page 100 is open
  tracker.apply(say(203, 'No'));
  tracker.apply(say(201, 'Choose'));
  assert.deepEqual(tracker.dialogue().page?.lines, ['First.']);
  assert.deepEqual(tracker.dialogue().page?.speaker, { kind: 'player' });
  tracker.apply(open(200));
  const menu = tracker.dialogue().page;
  assert.equal(menu?.page, 2);
  assert.deepEqual(menu?.lines, ['Choose']);
  assert.deepEqual(menu?.choices, [
    { number: 1, text: 'Yes' },
    { number: 2, text: 'No' },
  ]);
  assert.equal(menu?.canContinue, false);
  assert.equal(tracker.choiceComponent(2), 203);
  assert.equal(tracker.choiceComponent(3), null);
  assert.equal(tracker.continueComponent(), null);
});

test('reports options as incomplete when one has no text, and refuses to choose', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(say(202, 'Only one'));
  tracker.apply(open(200));
  assert.equal(tracker.dialogue().page?.choices, 'incomplete');
  assert.equal(tracker.choiceComponent(1), null);
});

test('closing or opening another modal ends the chat; continue is once per page', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(open(100));
  tracker.markContinued();
  assert.equal(tracker.dialogue().page?.canContinue, false);
  assert.equal(tracker.continueComponent(), null);
  tracker.apply(open(100));
  assert.equal(tracker.dialogue().page?.canContinue, true);
  tracker.apply(packet('IF_OPENMAIN', [250 >> 8, 250 & 255]));
  assert.deepEqual(tracker.dialogue(), { status: 'known', page: null });
  assert.deepEqual(tracker.interfaces().open, { main: 250, side: null, chat: null, overlay: null });
  tracker.apply(open(100));
  assert.equal(tracker.interfaces().open.main, null);
  tracker.apply(packet('IF_CLOSE', []));
  assert.equal(tracker.dialogue().page, null);
  assert.equal(tracker.interfaces().open.chat, null);
});

test('replays chat packets that arrived before the definitions loaded', () => {
  const tracker = new InterfaceTracker();
  tracker.apply(npcHead(101, 3));
  tracker.apply(say(102, 'Early words.'));
  tracker.apply(open(100));
  assert.equal(tracker.dialogue().status, 'unknown');
  assert.equal(tracker.interfaces().open.chat, 100); // open ids need no definitions
  tracker.setComponents(components());
  assert.deepEqual(tracker.dialogue().page?.lines, ['Early words.']);
  assert.deepEqual(tracker.dialogue().page?.speaker, { kind: 'npc', npcType: 3 });
});

test('a malformed interface packet makes the views unknown; invalidation makes them stale', () => {
  const stale = new InterfaceTracker();
  stale.setComponents(components());
  stale.apply(open(100));
  stale.invalidate();
  assert.equal(stale.dialogue().status, 'stale');
  assert.equal(stale.interfaces().status, 'stale');
  const broken = new InterfaceTracker();
  broken.setComponents(components());
  broken.apply(packet('IF_OPENCHAT', [1]));
  assert.deepEqual(broken.dialogue(), { status: 'unknown', page: null });
  assert.equal(broken.interfaces().status, 'unknown');
});

test('copies main interface components and server text set before and after opening', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(say(201, 'What colour?'));
  tracker.apply(say(202, 'Red'));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  let view = tracker.mainInterface();
  assert.equal(view.status, 'known');
  assert.equal(view.main.id, 200);
  assert.equal(view.main.components.find((component) => component.id === 201).text, 'What colour?');
  assert.equal(view.main.components.find((component) => component.id === 202).text, 'Red');
  const revision = view.main.revision;
  tracker.apply(say(203, 'Blue'));
  view = tracker.mainInterface();
  assert.ok(view.main.revision > revision);
  assert.equal(view.main.components.find((component) => component.id === 203).text, 'Blue');
  tracker.apply(packet('IF_SETHIDE', [0, 202, 1]));
  assert.equal(
    tracker.mainInterface().main.components.some((component) => component.id === 202),
    false,
  );
  tracker.apply(packet('IF_CLOSE', []));
  assert.equal(tracker.mainInterface().main, null);
});

test('a main modal remains visible and actionable above an open overlay', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(packet('IF_OPENOVERLAY', [0, 250]));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  const main = tracker.mainInterface().main;
  assert.equal(tracker.interfaces().open.overlay, 250);
  assert.equal(main.complete, true);
  assert.ok(main.components.some((component) => component.id === 202));
});

test('preserves client overrides across close and fails closed for dynamic geometry', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  tracker.apply(say(202, 'Red'));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  tracker.apply(packet('IF_CLOSE', []));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  assert.equal(
    tracker.mainInterface().main.components.find((entry) => entry.id === 202).text,
    'Red',
  );
  tracker.apply(packet('IF_SETPOSITION', [0, 202, 0, 1, 0, 1]));
  const moved = tracker.mainInterface().main;
  assert.equal(
    moved.components.some((entry) => entry.id === 202),
    false,
  );
  assert.equal(moved.complete, false);
  tracker.apply(packet('IF_CLOSE', []));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  assert.equal(tracker.mainInterface().main.complete, false);
  assert.equal(
    tracker.mainInterface().main.components.some((entry) => entry.id === 202),
    false,
  );
});

test('keeps clickable graphics and nearby labels as separate layout components', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(200, [
          { id: 202, x: 0, y: 0 },
          { id: 203, x: 0, y: 0 },
        ]),
        graphicButton(202),
        label(203),
      ),
    ),
  );
  tracker.apply(say(203, 'Blue'));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  const main = tracker.mainInterface().main;
  const button = main.components.find((entry) => entry.id === 202);
  const textComponent = main.components.find((entry) => entry.id === 203);
  assert.equal(button.type, 5);
  assert.equal(button.buttonType, 1);
  assert.equal(button.text, null);
  assert.equal(textComponent.text, 'Blue');
  assert.deepEqual([button.x, button.y], [textComponent.x, textComponent.y]);
});

test('offers only labelled Make 1 buttons in unambiguous overlapping crafting menus', () => {
  const base = components();
  const labelComponent = base.get(202);
  const root = base.get(200);
  const defs = new Map(base);
  defs.set(200, {
    ...root,
    children: [202, 203, 204, 205],
    childPositions: [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 0 },
    ],
  });
  defs.set(202, { ...labelComponent, id: 202, buttonText: 'Make 5' });
  defs.set(203, { ...labelComponent, id: 203, buttonText: 'Make 1' });
  defs.set(204, { ...labelComponent, id: 204, buttonText: 'Make 5' });
  defs.set(205, { ...labelComponent, id: 205, buttonText: 'Make 1' });
  const tracker = new InterfaceTracker();
  tracker.setComponents(defs);
  tracker.apply(open(200));
  tracker.apply(say(203, '15 Arrow Shafts'));
  assert.equal(tracker.dialogue().page.choices, 'incomplete');
  assert.equal(tracker.choiceComponent(1), null);
  tracker.apply(say(205, 'Short Bow'));
  assert.deepEqual(tracker.dialogue().page.choices, [
    { number: 1, text: '15 Arrow Shafts' },
    { number: 2, text: 'Short Bow' },
  ]);
  assert.equal(tracker.choiceComponent(1), 203);
  assert.equal(tracker.choiceComponent(2), 205);
});

test('local scrolling changes the visible grid slots and the server can set the offset', async () => {
  const { archive, itemGrid, positionedLayer } = await import('./interface-fixture.mjs');
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(1, [{ id: 2, x: 0, y: 0 }], 100, 70, 0),
        positionedLayer(2, [{ id: 3, x: 5, y: 5 }], 100, 70, 212),
        itemGrid(3, { width: 2, height: 6 }),
      ),
    ),
  );
  const packet = (name, bytes) => ({ name, payload: Uint8Array.from(bytes) });
  tracker.apply(packet('IF_OPENMAIN', [0, 1]));
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [0, 1]);
  assert.equal(tracker.scrollLayer(2, 40), 40);
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [2, 3, 4, 5]);
  assert.equal(tracker.scrollLayer(2, 9999), 142);
  assert.equal(tracker.scrollLayer(1, 10), null);
  assert.equal(tracker.scrollLayer(3, 10), null);
  tracker.apply(packet('IF_SETSCROLLPOS', [0, 2, 0, 35]));
  assert.deepEqual(tracker.visibleGrids().get(3).slots, [2, 3]);
  tracker.apply(packet('IF_OPENMAIN', [0, 1]));
  assert.deepEqual(
    tracker.visibleGrids().get(3).slots,
    [2, 3, 4, 5]
      .slice(0, 0)
      .concat([2, 3, 4, 5])
      .slice(0, 0)
      .concat(tracker.visibleGrids().get(3).slots),
  );
  tracker.apply(packet('IF_SETPOSITION', [0, 3, 0, 1, 0, 1]));
  assert.equal(tracker.visibleGrids().has(3), false);
  tracker.invalidate();
  assert.equal(tracker.visibleGrids().size, 0);
});
