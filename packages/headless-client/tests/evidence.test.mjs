import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameEvidence } from '../src/state/evidence.ts';

const packet = (name, bytes) => ({ name, payload: Uint8Array.from(bytes) });
const text = (value) => [...Buffer.from(`${value}\n`, 'latin1')];
const full = (component, slots) =>
  packet('UPDATE_INV_FULL', [
    component >> 8,
    component & 255,
    slots.length,
    ...slots.flatMap(([item, count]) => {
      const value = item === null ? 0 : item + 1;
      return [value >> 8, value & 255, count];
    }),
  ]);
const partial = (component, slot, item, count) =>
  packet('UPDATE_INV_PARTIAL', [
    component >> 8,
    component & 255,
    slot,
    (item + 1) >> 8,
    (item + 1) & 255,
    count,
  ]);
const stat = (skill, experience, level) =>
  packet('UPDATE_STAT', [
    skill,
    experience >>> 24,
    (experience >> 16) & 255,
    (experience >> 8) & 255,
    experience & 255,
    level,
  ]);

test('records messages and only reports experience changes it saw the start of', () => {
  const evidence = new GameEvidence();
  evidence.apply(stat(8, 0, 1));
  const mark = evidence.mark();
  evidence.apply(packet('MESSAGE_GAME', text('You get some logs.')));
  evidence.apply(stat(8, 25, 1));
  evidence.apply(stat(9, 50, 1));
  assert.deepEqual(evidence.since(mark), [
    { kind: 'message', text: 'You get some logs.' },
    { kind: 'experience', skill: 8, before: 0, after: 25 },
  ]);
  assert.deepEqual(evidence.since(evidence.mark()), []);
});

test('records base-level changes only between observed skill reports', () => {
  const evidence = new GameEvidence();
  assert.equal(evidence.levelChanges().status, 'unknown');
  evidence.apply(stat(8, 0, 1));
  evidence.apply(stat(9, 1000, 5));
  assert.deepEqual(evidence.levelChanges().events, []);
  evidence.apply(stat(8, 83, 2));
  evidence.apply(stat(8, 100, 2));
  assert.deepEqual(evidence.levelChanges().events, [
    { seq: 1, skill: 8, name: 'woodcutting', before: 1, after: 2, experience: 83 },
  ]);
  assert.deepEqual(evidence.levelChanges(1).events, []);
  evidence.apply(stat(8, 0, 1));
  assert.equal(evidence.levelChanges(1).events[0].after, 1);
  evidence.invalidate();
  assert.equal(evidence.levelChanges().status, 'stale');
});

test('level-change history reports dropped events', () => {
  const evidence = new GameEvidence();
  evidence.apply(stat(8, 0, 1));
  for (let i = 0; i < 101; i++) evidence.apply(stat(8, i % 2 === 0 ? 83 : 0, 1));
  assert.equal(evidence.levelChanges(0).missed, true);
  assert.equal(evidence.levelChanges(1).missed, false);
  assert.equal(evidence.levelChanges(0).events.length, 100);
});

test('reports backpack changes only against observed contents', () => {
  const evidence = new GameEvidence();
  evidence.apply(full(3214, [[10, 1]]));
  const mark = evidence.mark();
  evidence.apply(partial(3214, 3, 1511, 1));
  evidence.apply(
    full(3214, [
      [10, 1],
      [null, 0],
      [null, 0],
      [1511, 1],
    ]),
  );
  assert.deepEqual(evidence.since(mark), [
    {
      kind: 'inventory',
      component: 3214,
      slot: 3,
      before: { item: null, count: 0 },
      after: { item: 1511, count: 1 },
    },
  ]);
  evidence.apply(full(99, [[5, 1]]));
  assert.equal(evidence.since(mark)?.length, 1);
});

test('arbitrary container changes remain internal and never enter action or monitor evidence', () => {
  const evidence = new GameEvidence();
  evidence.apply(full(99, [[5, 1]]));
  const mark = evidence.mark();
  evidence.apply(partial(99, 0, 6, 2));
  evidence.apply(full(99, [[7, 3]]));
  assert.deepEqual(evidence.since(mark), []);
  assert.deepEqual(evidence.container(99), {
    status: 'known',
    slots: [{ slot: 0, item: 7, count: 3 }],
  });
});

test('malformed or out-of-sync data invalidates later evidence instead of guessing', () => {
  const evidence = new GameEvidence();
  const mark = evidence.mark();
  evidence.apply(partial(1, 0, 5, 1));
  assert.equal(evidence.since(mark), null);
  const stat1 = new GameEvidence();
  stat1.apply(packet('UPDATE_STAT', [1, 2, 3]));
  assert.equal(stat1.since(0), null);
});

test('overflow makes an old mark unusable', () => {
  const evidence = new GameEvidence();
  const mark = evidence.mark();
  for (let i = 0; i < 1001; i++) evidence.apply(packet('MESSAGE_GAME', text(`m${i}`)));
  assert.equal(evidence.since(mark), null);
  assert.equal(evidence.since(evidence.mark() - 1)?.length, 1);
});

test('reports only valid server-observed whole-percent run energy', () => {
  const evidence = new GameEvidence();
  assert.deepEqual(evidence.runEnergy(), { status: 'unknown', percent: null });
  evidence.apply(packet('UPDATE_RUNENERGY', [100]));
  assert.deepEqual(evidence.runEnergy(), { status: 'known', percent: 100 });
  evidence.apply(packet('UPDATE_RUNENERGY', [0]));
  assert.deepEqual(evidence.runEnergy(), { status: 'known', percent: 0 });
  evidence.invalidate();
  assert.deepEqual(evidence.runEnergy(), { status: 'stale', percent: 0 });

  for (const payload of [[], [101], [1, 2]]) {
    const malformed = new GameEvidence();
    malformed.apply(packet('UPDATE_RUNENERGY', payload));
    malformed.apply(packet('UPDATE_RUNENERGY', [50]));
    assert.deepEqual(malformed.runEnergy(), { status: 'unknown', percent: null });
    assert.deepEqual(malformed.since(0), []);
  }
});

test('reports the persistent run setting only from valid server variable updates', () => {
  const evidence = new GameEvidence();
  assert.deepEqual(evidence.runMode(), { status: 'unknown', mode: null });
  evidence.apply(packet('VARP_SMALL', [0, 12, 1]));
  assert.deepEqual(evidence.runMode(), { status: 'unknown', mode: null });
  evidence.apply(packet('VARP_SMALL', [0, 173, 1]));
  assert.deepEqual(evidence.runMode(), { status: 'known', mode: 'run' });
  evidence.apply(packet('VARP_LARGE', [0, 173, 0, 0, 0, 0]));
  assert.deepEqual(evidence.runMode(), { status: 'known', mode: 'walk' });
  evidence.invalidate();
  assert.deepEqual(evidence.runMode(), { status: 'stale', mode: 'walk' });
  for (const bad of [
    ['VARP_SMALL', [0, 173, 2]],
    ['VARP_SMALL', [0, 173, 255]],
    ['VARP_LARGE', [0, 173, 0, 0, 1, 0]],
  ]) {
    const malformed = new GameEvidence();
    malformed.apply(packet(bad[0], bad[1]));
    malformed.apply(packet('VARP_SMALL', [0, 173, 1]));
    assert.deepEqual(malformed.runMode(), { status: 'unknown', mode: null });
  }
});

test('the controls tab is known only from a valid server tab assignment', () => {
  const evidence = new GameEvidence();
  assert.equal(evidence.controlsTabAssigned(), false);
  evidence.apply(packet('IF_SETTAB', [0, 147, 11]));
  assert.equal(evidence.controlsTabAssigned(), true);
  evidence.apply(packet('IF_SETTAB', [255, 255, 11]));
  assert.equal(evidence.controlsTabAssigned(), false);
  evidence.apply(packet('IF_SETTAB', [0, 147, 11]));
  evidence.invalidate();
  assert.equal(evidence.controlsTabAssigned(), false);
  const malformed = new GameEvidence();
  malformed.apply(packet('IF_SETTAB', [0, 147]));
  malformed.apply(packet('IF_SETTAB', [0, 147, 11]));
  assert.equal(malformed.controlsTabAssigned(), false);
});

test('reports unknown, not empty, before anything is observed', () => {
  const evidence = new GameEvidence();
  assert.deepEqual(evidence.container(3214), { status: 'unknown', slots: [] });
  assert.deepEqual(evidence.skills(), { status: 'unknown', skills: [] });
});

test('exposes current occupied slots and skills as copies, tracking later changes', () => {
  const evidence = new GameEvidence();
  evidence.apply(
    full(3214, [
      [10, 1],
      [null, 0],
      [20, 5],
    ]),
  );
  evidence.apply(stat(8, 1200, 11));
  evidence.apply(stat(0, 0, 1));
  assert.deepEqual(evidence.container(3214), {
    status: 'known',
    slots: [
      { slot: 0, item: 10, count: 1 },
      { slot: 2, item: 20, count: 5 },
    ],
  });
  assert.deepEqual(evidence.skills().skills, [
    { skill: 0, name: 'attack', currentLevel: 1, baseLevel: 1, experience: 0 },
    { skill: 8, name: 'woodcutting', currentLevel: 11, baseLevel: 10, experience: 1200 },
  ]);
  evidence.apply(partial(3214, 1, 30, 2));
  evidence.apply(stat(8, 1300, 12));
  assert.equal(evidence.container(3214).slots.length, 3);
  assert.equal(evidence.skills().skills[1].currentLevel, 12);
  const copy = evidence.container(3214);
  copy.slots.length = 0;
  assert.equal(evidence.container(3214).slots.length, 3);
  assert.deepEqual(evidence.container(1688), { status: 'unknown', slots: [] });
});

test('marks observed state stale after invalidation without discarding the last view', () => {
  const evidence = new GameEvidence();
  evidence.apply(full(3214, [[10, 1]]));
  evidence.apply(stat(8, 5, 1));
  evidence.invalidate();
  assert.equal(evidence.container(3214).status, 'stale');
  assert.equal(evidence.skills().status, 'stale');
  assert.equal(evidence.container(3214).slots.length, 1);
  assert.equal(new GameEvidence().container(3214).status, 'unknown');
});

test('an invalid packet makes the views unknown rather than a guess', () => {
  const evidence = new GameEvidence();
  evidence.apply(full(3214, [[10, 1]]));
  evidence.apply(packet('UPDATE_INV_PARTIAL', [0x0c, 0x8e]));
  evidence.apply(packet('UPDATE_INV_PARTIAL', [9, 9, 9]));
  assert.equal(evidence.container(3214).status, 'unknown');
});

test('derives base level from experience as the client does, apart from the reported level', () => {
  const evidence = new GameEvidence();
  evidence.apply(stat(3, 1160, 7));
  evidence.apply(stat(4, 83, 4));
  evidence.apply(stat(5, 13034431, 99));
  evidence.apply(stat(19, 0, 1));
  const [hitpoints, ranged, prayer, unused] = evidence
    .skills()
    .skills.map((s) => [s.name, s.baseLevel, s.currentLevel]);
  assert.deepEqual(hitpoints, ['hitpoints', 10, 7]);
  assert.deepEqual(ranged, ['ranged', 2, 4]);
  assert.deepEqual(prayer, ['prayer', 99, 99]);
  assert.deepEqual(unused, [null, 1, 1]);
});

test('numbers messages, returns only later ones, and says when older ones were dropped', () => {
  const evidence = new GameEvidence();
  assert.deepEqual(evidence.messages(), { status: 'known', messages: [], missed: false });
  evidence.apply(packet('MESSAGE_GAME', text('one')));
  evidence.apply(packet('MESSAGE_GAME', text('two')));
  assert.deepEqual(evidence.messages().messages, [
    { seq: 1, text: 'one' },
    { seq: 2, text: 'two' },
  ]);
  assert.deepEqual(evidence.messages(1), {
    status: 'known',
    messages: [{ seq: 2, text: 'two' }],
    missed: false,
  });
  for (let i = 3; i <= 150; i++) evidence.apply(packet('MESSAGE_GAME', text(`m${i}`)));
  const late = evidence.messages(0);
  assert.equal(late.messages.length, 100);
  assert.equal(late.messages[0].seq, 51);
  assert.equal(late.missed, true);
  assert.equal(evidence.messages(60).missed, false);
  late.messages[0].text = 'changed';
  assert.equal(evidence.messages().messages[0].text, 'm51');
  evidence.invalidate();
  assert.equal(evidence.messages().status, 'stale');
});

test('host container snapshot revisions count full and partial packets, including unchanged packets', () => {
  const evidence = new GameEvidence();
  const full = packet('UPDATE_INV_FULL', [0x0c, 0x8e, 1, 0, 11, 5]);
  evidence.apply(full);
  assert.equal(evidence.containerSnapshot(3214).revision, 1);
  evidence.apply(full);
  assert.equal(evidence.containerSnapshot(3214).revision, 2);
  evidence.apply(packet('UPDATE_INV_PARTIAL', [0x0c, 0x8e, 0, 0, 11, 6]));
  assert.equal(evidence.containerSnapshot(3214).revision, 3);
  evidence.invalidate();
  assert.equal(evidence.containerSnapshot(3214).status, 'stale');
});
