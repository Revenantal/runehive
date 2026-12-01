import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SceneFreshness } from '../src/navigation/scene-freshness.ts';

const invalidating = [
  'REBUILD_NORMAL',
  'UPDATE_ZONE_FULL_FOLLOWS',
  'UPDATE_ZONE_PARTIAL_FOLLOWS',
  'UPDATE_ZONE_PARTIAL_ENCLOSED',
  'LOC_ADD_CHANGE',
  'LOC_DEL',
  'P_LOCMERGE',
  'LOC_ANIM',
];

test('static assets alone cannot establish current scene confidence', () => {
  const scene = new SceneFreshness();
  const capture = scene.beginCapture();
  assert.equal(scene.commitCapture(capture, false), null);
  assert.equal(scene.commitCapture(capture, true), null);
  assert.equal(scene.commitCapture({}, true), null);
});

test('each collision change invalidates capture and committed scene tickets', () => {
  for (const name of invalidating) {
    const scene = new SceneFreshness();
    const pending = scene.beginCapture();
    const committed = scene.commitCapture(scene.beginCapture(), true);
    assert.equal(committed.isCurrent(), true);
    scene.onPacket(name);
    assert.equal(scene.commitCapture(pending, true), null);
    assert.equal(committed.isCurrent(), false);
  }
});

test('unrelated packets preserve freshness and disconnect permanently invalidates it', () => {
  const scene = new SceneFreshness();
  const ticket = scene.commitCapture(scene.beginCapture(), true);
  scene.onPacket('UPDATE_STAT');
  assert.equal(ticket.isCurrent(), true);
  scene.disconnect();
  assert.equal(ticket.isCurrent(), false);
  assert.equal(scene.commitCapture(scene.beginCapture(), true), null);
});

test('partial incoming frames invalidate tickets and block capture until completed', () => {
  const scene = new SceneFreshness();
  const old = scene.commitCapture(scene.beginCapture(), true);
  scene.setInputIncomplete(true);
  assert.equal(old.isCurrent(), false);
  assert.equal(scene.commitCapture(scene.beginCapture(), true), null);
  scene.setInputIncomplete(false);
  assert.equal(old.isCurrent(), false);
  assert.equal(scene.commitCapture(scene.beginCapture(), true).isCurrent(), true);
});
