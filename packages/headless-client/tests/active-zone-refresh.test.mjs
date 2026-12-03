import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeZoneWindow } from '../src/navigation/active-zone-window.ts';
import { ActiveZoneRefresh } from '../src/navigation/active-zone-refresh.ts';

const origin = { x: 3200, z: 3200 };
const start = { x: 3248, z: 3248 };
const east = { x: 3256, z: 3248 };
const window = (center) => activeZoneWindow(origin, center, 0);
const id = ({ x, z }) => `${x}:${z}`;
const entered = (from, to) => {
  const old = new Set(window(from).map(id));
  return window(to).filter((zone) => !old.has(id(zone)));
};
const resetAll = (tracker, zones) => zones.forEach((zone) => tracker.reset(zone));

test('carries only retained resets and requires entering zones and a later boundary', () => {
  const tracker = new ActiveZoneRefresh(origin, start, 0);
  resetAll(tracker, window(start));
  assert.equal(tracker.isFresh(49), false);
  tracker.boundary();
  assert.equal(tracker.isFresh(49), true);
  tracker.shift(east);
  tracker.boundary();
  assert.equal(tracker.isFresh(49), false);
  resetAll(tracker, entered(start, east));
  assert.equal(tracker.isFresh(49), false);
  tracker.boundary();
  assert.equal(tracker.isFresh(49), true);
  tracker.change({ ...start, level: 0 });
  assert.equal(tracker.isFresh(49), false);
  tracker.boundary();
  assert.equal(tracker.isFresh(49), true);
});

test('all adjacent cardinal and diagonal shifts require only newly entering resets', () => {
  for (const dx of [-8, 0, 8])
    for (const dz of [-8, 0, 8]) {
      if (dx === 0 && dz === 0) continue;
      const next = { x: start.x + dx, z: start.z + dz };
      const tracker = new ActiveZoneRefresh(origin, start, 0);
      resetAll(tracker, window(start));
      tracker.boundary();
      tracker.shift(next);
      const added = entered(start, next);
      assert.equal(added.length, dx !== 0 && dz !== 0 ? 13 : 7);
      resetAll(tracker, added.slice(1));
      tracker.boundary();
      assert.equal(tracker.isFresh(49), false);
      tracker.reset(added[0]);
      tracker.boundary();
      assert.equal(tracker.isFresh(49), true);
    }
});

test('returning to a previously left zone requires a new reset', () => {
  const tracker = new ActiveZoneRefresh(origin, start, 0);
  resetAll(tracker, window(start));
  tracker.boundary();
  tracker.shift(east);
  resetAll(tracker, entered(start, east));
  tracker.boundary();
  tracker.shift(start);
  tracker.boundary();
  assert.equal(tracker.isFresh(49), false);
  resetAll(tracker, entered(east, start));
  tracker.boundary();
  assert.equal(tracker.isFresh(49), true);
});

test('rejects skipped windows, wrong levels and unexpected resets permanently', () => {
  for (const invalidate of [
    (tracker) => tracker.shift({ x: start.x + 16, z: start.z }),
    (tracker) => tracker.shift({ x: start.x + 1, z: start.z }),
    (tracker) => tracker.reset({ ...window(start)[0], level: 1 }),
    (tracker) => tracker.reset({ x: 3200, z: 3200, level: 0 }),
  ]) {
    const tracker = new ActiveZoneRefresh(origin, start, 0);
    invalidate(tracker);
    resetAll(tracker, window(start));
    tracker.boundary();
    assert.equal(tracker.isFresh(49), false);
  }
});

test('rejects updates outside the window or before their reset', () => {
  for (const change of [
    { x: 3200, z: 3200, level: 0 },
    { ...start, level: 1 },
    { ...start, level: 0 },
  ]) {
    const tracker = new ActiveZoneRefresh(origin, start, 0);
    tracker.change(change);
    resetAll(tracker, window(start));
    tracker.boundary();
    assert.equal(tracker.isFresh(49), false);
  }
});

test('uses clipped window sizes and rejects incorrect candidate coverage counts', () => {
  const tracker = new ActiveZoneRefresh(origin, origin, 0);
  resetAll(tracker, window(origin));
  tracker.boundary();
  assert.equal(tracker.isFresh(16), true);
  assert.equal(tracker.isFresh(49), false);
});
