import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInterfaceObserver } from '../../tools/headless-experiment/interface-observer.mjs';

const components = new Map([
  [10, { children: [11] }],
  [11, { children: [10] }],
]);

test('tracks assigned tabs, open interfaces and text identities without retaining text', () => {
  const observer = createInterfaceObserver(components);
  observer.apply({ name: 'IF_SETTAB', payload: Buffer.from([0, 10, 2]) });
  observer.apply({ name: 'IF_OPENMAIN', payload: Buffer.from([0, 10]) });
  observer.apply({
    name: 'IF_SETTEXT',
    payload: Buffer.from([0, 11, 115, 101, 99, 114, 101, 116, 10]),
  });
  assert.deepEqual(observer.snapshot(), {
    tabs: [[2, 10]],
    activeTab: null,
    main: 10,
    side: null,
    updatedText: [11],
    revision: 3,
  });
  assert.deepEqual([...observer.members(10)], [10, 11]);
  observer.selectTab(2);
  assert.equal(observer.snapshot().activeTab, 2);
  assert.throws(() => observer.selectTab(3), /TAB_NOT_AVAILABLE/);
  assert.equal(observer.members(12), null);
  observer.apply({ name: 'IF_CLOSE', payload: Buffer.alloc(0) });
  assert.equal(observer.snapshot().main, null);
});

test('rejects malformed updates without mutating known state', () => {
  const observer = createInterfaceObserver(components);
  assert.throws(
    () => observer.apply({ name: 'IF_SETTAB', payload: Buffer.alloc(2) }),
    /INVALID_TAB/,
  );
  assert.throws(
    () => observer.apply({ name: 'IF_SETTEXT', payload: Buffer.from([0, 1, 65]) }),
    /INVALID_INTERFACE_TEXT/,
  );
  assert.deepEqual(observer.snapshot(), {
    tabs: [],
    activeTab: null,
    main: null,
    side: null,
    updatedText: [],
    revision: 0,
  });
});
