import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MovementController } from '../src/actions/movement-controller.ts';
import { MovementGate } from '../src/actions/movement-gate.ts';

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

test('a walk that lost scene evidence stops blocking other actions; a cancelled one still does', async () => {
  const lost = fixture();
  const action = lost.controller.moveTo(destination, new AbortController().signal);
  await Promise.resolve();
  lost.invalidateScene();
  lost.controller.update({ status: 'known', tile: { ...destination, x: 3202 } });
  assert.equal((await action).reason, 'observation-invalidated');
  assert.equal(lost.controller.hasUnresolved(), true, 'still unresolved for another walk');
  assert.equal(lost.controller.blocksLogout(), false, 'but not blocking another action');
  const cancelled = fixture();
  const abort = new AbortController();
  const second = cancelled.controller.moveTo(destination, abort.signal);
  await Promise.resolve();
  abort.abort();
  await second;
  assert.equal(cancelled.controller.blocksLogout(), true);
});

test('a walk whose write failed keeps blocking other actions', async () => {
  const current = { status: 'known', tile: { x: 3201, z: 3201, level: 0 } };
  const controller = new MovementController({
    position: () => current,
    scene: () => ({
      origin: { x: 3200, z: 3200 },
      level: 0,
      grid: { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) },
      ticket: { isCurrent: () => true },
    }),
    async send() {
      throw new Error('write failed');
    },
  });
  const outcome = await controller.moveTo(destination, new AbortController().signal);
  assert.equal(outcome.status, 'unknown');
  assert.equal(controller.blocksLogout(), true);
});

test('timeout preserves the gate even after a later observed arrival', async () => {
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
  assert.equal(
    (await controller.moveTo({ ...destination, z: 3202 }, new AbortController().signal)).reason,
    'action-unresolved',
  );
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

test('a walk may cross zones in one request', async () => {
  const f = fixture();
  f.setPosition({ status: 'known', tile: { x: 3207, z: 3201, level: 0 } });
  const target = { x: 3220, z: 3205, level: 0 };
  const action = f.controller.moveTo(target, new AbortController().signal);
  await Promise.resolve();
  assert.equal(f.sent.length, 1);
  f.controller.update({ status: 'known', tile: target });
  assert.deepEqual(await action, { status: 'completed', reason: 'arrival-observed' });
});

test('a hand-over ends a far leg near its destination and allows an immediate follow-on', async () => {
  const f = fixture();
  f.setPosition({ status: 'known', tile: { x: 3201, z: 3201, level: 0 } });
  const far = { x: 3230, z: 3201, level: 0 };
  const first = f.controller.moveTo(far, new AbortController().signal, 3);
  await Promise.resolve();
  f.controller.update({ status: 'known', tile: { x: 3220, z: 3201, level: 0 } });
  f.controller.update({ status: 'known', tile: { x: 3227, z: 3201, level: 0 } });
  assert.deepEqual(await first, { status: 'unknown', reason: 'handed-off-near-destination' });
  f.setPosition({ status: 'known', tile: { x: 3227, z: 3201, level: 0 } });
  const second = f.controller.moveTo({ x: 3240, z: 3201, level: 0 }, new AbortController().signal);
  await Promise.resolve();
  assert.equal(f.sent.length, 2, 'the follow-on walk is sent without waiting for arrival');
  f.controller.update({ status: 'known', tile: { x: 3240, z: 3201, level: 0 } });
  assert.equal((await second).status, 'completed');
});

test('no hand-over happens for a near destination, an exact arrival or an unsettled write', async () => {
  const near = fixture();
  const close = { x: 3205, z: 3201, level: 0 };
  const walk = near.controller.moveTo(close, new AbortController().signal, 3);
  await Promise.resolve();
  near.controller.update({ status: 'known', tile: close });
  assert.equal((await walk).status, 'completed');
  const exact = fixture();
  const far = { x: 3230, z: 3201, level: 0 };
  const farWalk = exact.controller.moveTo(far, new AbortController().signal, 3);
  await Promise.resolve();
  exact.controller.update({ status: 'known', tile: far });
  assert.equal((await farWalk).status, 'completed');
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

test('arrival cannot release the gate before a pending send succeeds', async () => {
  const f = fixture();
  const guard = new MovementGate();
  let settle;
  const write = new Promise((resolve) => {
    settle = resolve;
  });
  const controller = new MovementController(
    {
      position: () => ({ status: 'known', tile: { x: 3201, z: 3201, level: 0 } }),
      scene: () => f.scene,
      send: () => write,
    },
    guard,
  );
  const action = controller.moveTo(destination, new AbortController().signal);
  controller.update({ status: 'known', tile: destination });
  assert.equal(guard.snapshot().status, 'active');
  assert.equal(
    (await controller.moveTo(destination, new AbortController().signal)).reason,
    'action-unresolved',
  );
  settle();
  assert.deepEqual(await action, { status: 'completed', reason: 'arrival-observed' });
});

test('pending send failure or cancellation preserves uncertainty despite buffered arrival', async () => {
  for (const mode of ['failure', 'abort']) {
    const f = fixture();
    const guard = new MovementGate();
    let resolveSend;
    let rejectSend;
    const write = new Promise((resolve, reject) => {
      resolveSend = resolve;
      rejectSend = reject;
    });
    const abort = new AbortController();
    const controller = new MovementController(
      {
        position: () => ({ status: 'known', tile: { x: 3201, z: 3201, level: 0 } }),
        scene: () => f.scene,
        send: () => write,
      },
      guard,
    );
    const action = controller.moveTo(destination, abort.signal);
    controller.update({ status: 'known', tile: destination });
    if (mode === 'failure') rejectSend(new Error('failed'));
    else {
      abort.abort();
      resolveSend();
    }
    assert.equal((await action).status, 'unknown');
    assert.equal(guard.snapshot().status, 'unknown');
    assert.equal(
      (await controller.moveTo(destination, new AbortController().signal)).reason,
      'action-unresolved',
    );
  }
});

test('another controller cannot complete an active action through the shared gate', async () => {
  const first = fixture();
  const guard = new MovementGate();
  const start = { status: 'known', tile: { x: 3201, z: 3201, level: 0 } };
  const adapters = { position: () => start, scene: () => first.scene, async send() {} };
  const a = new MovementController(adapters, guard);
  const b = new MovementController(adapters, guard);
  const action = a.moveTo(destination, new AbortController().signal);
  await Promise.resolve();
  b.update({ status: 'known', tile: destination });
  assert.equal(guard.snapshot().status, 'active');
  assert.equal(
    (await b.moveTo(destination, new AbortController().signal)).reason,
    'action-unresolved',
  );
  a.invalidate();
  assert.equal((await action).status, 'unknown');
});

test('a finished controller cannot settle or invalidate a later owner action', async () => {
  const f = fixture();
  const guard = new MovementGate();
  const start = { status: 'known', tile: { x: 3201, z: 3201, level: 0 } };
  const adapters = { position: () => start, scene: () => f.scene, async send() {} };
  const a = new MovementController(adapters, guard);
  const b = new MovementController(adapters, guard);
  const one = a.moveTo(destination, new AbortController().signal);
  await Promise.resolve();
  a.update({ status: 'known', tile: destination });
  assert.equal((await one).status, 'completed');
  const two = b.moveTo({ ...destination, z: 3202 }, new AbortController().signal);
  await Promise.resolve();
  a.update({ status: 'known', tile: { ...destination, z: 3202 } });
  a.invalidate();
  assert.equal(guard.snapshot().status, 'active');
  b.update({ status: 'known', tile: { ...destination, z: 3202 } });
  assert.equal((await two).status, 'completed');
});

test('scene invalidation remains unknown even if arrival is reported simultaneously', async () => {
  const { controller, invalidateScene, sent } = fixture();
  const action = controller.moveTo(destination, new AbortController().signal);
  await Promise.resolve();
  invalidateScene();
  controller.update({ status: 'known', tile: destination });
  assert.deepEqual(await action, { status: 'unknown', reason: 'observation-invalidated' });
  controller.update({ status: 'known', tile: destination });
  // Without a fresh scene, the follow-on walk is refused before anything is sent.
  assert.equal(
    (await controller.moveTo(destination, new AbortController().signal)).reason,
    'scene-or-position-unavailable',
  );
  assert.equal(sent.length, 1);
});

test('a walk may follow a mid-walk scene change once a fresh scene is checked, leaving the old outcome unknown', async () => {
  let fresh = { isCurrent: () => true };
  const sent = [];
  const grid = { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) };
  let position = { status: 'known', tile: { x: 3201, z: 3201, level: 0 } };
  const controller = new MovementController({
    position: () => position,
    scene: () => ({ origin: { x: 3200, z: 3200 }, level: 0, grid, ticket: fresh }),
    async send(start, points) {
      sent.push({ start, points });
    },
  });
  const first = controller.moveTo(destination, new AbortController().signal);
  await Promise.resolve();
  const old = fresh;
  fresh = { isCurrent: () => true };
  old.isCurrent = () => false;
  controller.update({ status: 'known', tile: { ...destination, x: 3202 } });
  assert.deepEqual(await first, { status: 'unknown', reason: 'observation-invalidated' });
  position = { status: 'known', tile: destination };
  const next = controller.moveTo({ ...destination, z: 3202 }, new AbortController().signal);
  await Promise.resolve();
  assert.equal(sent.length, 2);
  controller.update({ status: 'known', tile: { ...destination, z: 3202 } });
  assert.deepEqual(await next, { status: 'completed', reason: 'arrival-observed' });
});

test('a scene change does not release a walk whose write failed or was cancelled', async () => {
  for (const mode of ['failure', 'abort']) {
    let current = { isCurrent: () => true };
    let finish;
    let fail;
    const write = new Promise((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    let sends = 0;
    const abort = new AbortController();
    const controller = new MovementController({
      position: () => ({ status: 'known', tile: { x: 3201, z: 3201, level: 0 } }),
      scene: () => ({
        origin: { x: 3200, z: 3200 },
        level: 0,
        grid: { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) },
        ticket: current,
      }),
      send: () => {
        sends++;
        return write;
      },
    });
    const action = controller.moveTo(destination, abort.signal);
    const old = current;
    current = { isCurrent: () => true };
    old.isCurrent = () => false;
    controller.update({ status: 'known', tile: { x: 3202, z: 3201, level: 0 } });
    if (mode === 'failure') fail(new Error('write failed'));
    else {
      abort.abort();
      finish();
    }
    assert.equal((await action).status, 'unknown');
    assert.equal(
      (await controller.moveTo(destination, new AbortController().signal)).reason,
      'action-unresolved',
    );
    assert.equal(sends, 1);
  }
});

test('human interruption leaves the old walk unknown but permits a new walk', async () => {
  const { controller, sent } = fixture();
  const action = controller.moveTo(destination, new AbortController().signal);
  await Promise.resolve();
  controller.invalidate('human-input-observed');
  assert.deepEqual(await action, { status: 'unknown', reason: 'human-input-observed' });
  controller.update({ status: 'known', tile: destination });
  const nextDestination = { ...destination, z: 3202 };
  const next = controller.moveTo(nextDestination, new AbortController().signal);
  await Promise.resolve();
  assert.equal(sent.length, 2);
  controller.update({ status: 'known', tile: nextDestination });
  assert.deepEqual(await next, { status: 'completed', reason: 'arrival-observed' });
});

test('human interruption cannot replace a walk while its write is pending', async () => {
  const f = fixture();
  let finishWrite;
  const write = new Promise((resolve) => {
    finishWrite = resolve;
  });
  let sends = 0;
  const controller = new MovementController({
    position: () => ({ status: 'known', tile: { x: 3201, z: 3201, level: 0 } }),
    scene: () => f.scene,
    send: async () => {
      sends++;
      if (sends === 1) await write;
    },
  });
  const first = controller.moveTo(destination, new AbortController().signal);
  controller.invalidate('human-input-observed');
  assert.equal(
    (await controller.moveTo(destination, new AbortController().signal)).reason,
    'action-unresolved',
  );
  finishWrite();
  assert.equal((await first).reason, 'human-input-observed');
  const second = controller.moveTo(destination, new AbortController().signal);
  await Promise.resolve();
  assert.equal(sends, 2);
  controller.update({ status: 'known', tile: destination });
  assert.equal((await second).status, 'completed');
});

test('a later action reports the default invalidation reason again', async () => {
  const { controller } = fixture();
  const first = controller.moveTo(destination, new AbortController().signal);
  await Promise.resolve();
  controller.invalidate('human-input-observed');
  await first;
  const abort = new AbortController();
  const second = controller.moveTo({ ...destination, z: 3202 }, abort.signal);
  await Promise.resolve();
  abort.abort();
  assert.equal((await second).reason, 'observation-invalidated');
});
