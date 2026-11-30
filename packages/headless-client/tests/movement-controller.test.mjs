import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MovementController } from '../src/actions/movement-controller.ts';

/** Supplies a synthetic reconciled scene and records walk requests. */
function fixture() {
  let current = { status: 'known', tile: { x: 3201, z: 3201, level: 0 } };
  let fresh = true;
  const sent = [];
  const scene = {
    origin: { x: 3200, z: 3200 },
    level: 0,
    grid: { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) },
    ticket: { isCurrent: () => fresh },
  };
  const controller = new MovementController({
    position: () => current,
    scene: () => scene,
    async send(start, points) {
      sent.push({ start, points });
    },
  });
  return {
    controller,
    sent,
    scene,
    setPosition(value) {
      current = value;
    },
    invalidateScene() {
      fresh = false;
    },
  };
}
const destination = { x: 3203, z: 3201, level: 0 };

test('only completes after arrival and prevents overlapping actions', async () => {
  const { controller, sent } = fixture();
  const action = controller.moveTo(destination, new AbortController().signal);
  await Promise.resolve();
  assert.equal(sent.length, 1);
  assert.deepEqual(await controller.moveTo(destination, new AbortController().signal), {
    status: 'unknown',
    reason: 'action-unresolved',
  });
  controller.update({ status: 'known', tile: { ...destination, x: 3202 } });
  controller.update({ status: 'known', tile: destination });
  assert.deepEqual(await action, { status: 'completed', reason: 'arrival-observed' });
});

test('timeout preserves the gate until later observed arrival', async () => {
  const { controller } = fixture();
  const abort = new AbortController();
  const action = controller.moveTo(destination, abort.signal);
  await Promise.resolve();
  abort.abort();
  assert.deepEqual(await action, { status: 'unknown', reason: 'observation-invalidated' });
  assert.equal(
    (await controller.moveTo(destination, new AbortController().signal)).reason,
    'action-unresolved',
  );
  controller.update({ status: 'known', tile: destination });
  const next = controller.moveTo({ ...destination, z: 3202 }, new AbortController().signal);
  await Promise.resolve();
  controller.update({ status: 'known', tile: { ...destination, z: 3202 } });
  assert.equal((await next).status, 'completed');
});

test('unavailable scene, changed state and no route do not send requests', async () => {
  const one = fixture();
  one.invalidateScene();
  assert.equal(
    (await one.controller.moveTo(destination, new AbortController().signal)).reason,
    'scene-or-position-unavailable',
  );
  assert.equal(one.sent.length, 0);
  const two = fixture();
  two.scene.grid.blocked[3 * 64 + 1] = 1;
  assert.equal(
    (await two.controller.moveTo(destination, new AbortController().signal)).reason,
    'no-route-in-scene',
  );
  assert.equal(two.sent.length, 0);
  const three = fixture();
  three.setPosition({ status: 'stale' });
  assert.equal(
    (await three.controller.moveTo(destination, new AbortController().signal)).reason,
    'scene-or-position-unavailable',
  );
  assert.equal(three.sent.length, 0);
});

test('failed send leaves action unresolved rather than retrying', async () => {
  const f = fixture();
  const controller = new MovementController({
    position: () => ({ status: 'known', tile: { x: 3201, z: 3201, level: 0 } }),
    scene: () => f.scene,
    async send() {
      throw new Error('failure');
    },
  });
  assert.equal(
    (await controller.moveTo(destination, new AbortController().signal)).reason,
    'request-outcome-unknown',
  );
  assert.equal(
    (await controller.moveTo(destination, new AbortController().signal)).reason,
    'action-unresolved',
  );
});
