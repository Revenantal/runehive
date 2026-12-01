import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createViewerSynchronization } from '../../tools/headless-monitor/viewer-synchronization.mjs';

test('requires the live marker, login and consecutive empty stream polls', () => {
  const sync = createViewerSynchronization({ quietPolls: 3 });
  assert.equal(sync.poll(true, 0), 'synchronizing');
  sync.live();
  assert.equal(sync.poll(false, 0), 'synchronizing');
  assert.equal(sync.poll(true, 0), 'synchronizing');
  assert.equal(sync.poll(true, 2), 'synchronizing');
  assert.equal(sync.poll(true, 0), 'synchronizing');
  assert.equal(sync.poll(true, 0), 'synchronizing');
  assert.equal(sync.poll(true, 0), 'ready');
});

test('estimates replay progress only after the live marker and caps it until ready', () => {
  const sync = createViewerSynchronization({ quietPolls: 2 });
  sync.frame(100);
  assert.equal(sync.progress(), null);
  sync.live();
  sync.frame(100);
  sync.poll(true, 75);
  assert.equal(sync.progress(), 25);
  sync.poll(true, 90);
  assert.equal(sync.progress(), 25);
  sync.poll(true, 0);
  assert.equal(sync.progress(), 99);
  sync.poll(true, 0);
  assert.equal(sync.progress(), 100);
});

test('a failure remains unavailable even after replay and login', () => {
  const sync = createViewerSynchronization();
  sync.fail();
  assert.equal(sync.progress(), null);
  sync.live();
  for (let i = 0; i < 10; i++) assert.equal(sync.poll(true, 0), 'unavailable');
});
