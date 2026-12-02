import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeInterfaceComponents } from '../src/interface/components.ts';
import { InterfaceTracker } from '../src/state/interfaces.ts';
import { archive, label, layer } from './interface-fixture.mjs';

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
  assert.throws(() => decodeInterfaceComponents(Uint8Array.of(0, 5, 1)), /TRUNCATED|INVALID/);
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
