import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import {
  runSealedScript,
  runValidatedSealedScript,
  wallSelfCheck,
  wallSupported,
} from '../../tools/script-wall/wall.mjs';
import { formatScriptSource } from '../../tools/headless-client/script-validation.mjs';
import { run as walkLoop } from '../../tools/headless-client/scripts/navigation/walk-loop.mjs';
import { createScriptRunner } from '../../tools/headless-client/script-runner.mjs';
import { createRecoveryStore } from '../../tools/bot-service/recovery-store.mjs';
import { HostInteraction } from '../../packages/headless-client/src/session/host-interaction.ts';
import { HostDialogue } from '../../packages/headless-client/src/session/host-dialogue.ts';
import { InterfaceTracker } from '../../packages/headless-client/src/state/interfaces.ts';
import { decodeInterfaceComponents } from '../../packages/headless-client/src/interface/components.ts';
import {
  archive,
  itemGrid,
  label,
  layer,
  positionedLayer,
} from '../../packages/headless-client/tests/interface-fixture.mjs';
import { GameEvidence } from '../../packages/headless-client/src/state/evidence.ts';
import { withLocalJourney } from '../../tools/headless-client/script-local-journey.mjs';

const supported = wallSupported();
const skip = supported.ok ? false : `sealed wall unavailable: ${supported.reason}`;

/** A host player with the same shape as the real capability view. */
function fakePlayer(log = []) {
  return {
    position: () => ({ status: 'known', tile: { x: 3200, z: 3200, level: 0 } }),
    isIdle: () => ({ status: 'known', idle: false, evidence: 'movement-step' }),
    runEnergy: () => ({ status: 'known', percent: 73 }),
    runMode: () => ({ status: 'known', mode: 'run' }),
    messages: () => ({ status: 'known', messages: [{ seq: 1, text: 'a' }], missed: false }),
    publicChat: () => ({ status: 'known', messages: [], missed: false }),
    localHitmarks: () => ({
      status: 'known',
      events: [{ seq: 2, damage: 0, type: 0, health: 7, totalHealth: 10 }],
      missed: true,
    }),
    levelChanges: () => ({
      status: 'known',
      events: [{ seq: 1, skill: 8, name: 'woodcutting', before: 1, after: 2, experience: 83 }],
      missed: false,
    }),
    walkTo: async (tile, signal) => {
      assert.ok(signal instanceof AbortSignal);
      log.push(tile);
      return { status: 'completed', reason: 'arrival-observed', requestSent: true };
    },
  };
}

async function script(t, code) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-wall-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'script.mjs');
  await writeFile(file, code);
  return file;
}

test('the self-check passes and proves a positive control', { skip }, async () => {
  assert.deepEqual(await wallSelfCheck(), { ok: true });
});

test('a script uses cached views and typed actions through the wall', { skip }, async (t) => {
  const log = [];
  const file = await script(
    t,
    `export async function run(player) {
      const tile = player.position().tile;
      const first = await player.walkTo({ x: tile.x, z: tile.z + 2, level: 0 });
      if (first.status !== 'completed' || player.messages(0).messages.length !== 1) throw new Error('bad');
      if (player.messages(1).messages.length !== 0) throw new Error('after');
      if (player.isIdle().idle !== false || player.isIdle().evidence !== 'movement-step') throw new Error('idle');
      if (player.runEnergy().percent !== 73) throw new Error('energy');
      if (player.runMode().mode !== 'run') throw new Error('mode');
      if (!player.localHitmarks(0).missed || player.localHitmarks(1).events[0].damage !== 0 || player.localHitmarks(2).events.length) throw new Error('hitmarks');
      if (player.levelChanges(0).events[0].after !== 2 || player.levelChanges(1).events.length !== 0) throw new Error('levels');
      player.position().tile.x = 1; // a copy: changing it must not matter
      if (player.position().tile.x !== 3200) throw new Error('shared');
    }`,
  );
  const result = await runSealedScript({
    scriptPath: file,
    player: fakePlayer(log),
    signal: new AbortController().signal,
  });
  assert.deepEqual(result, { status: 'finished', reason: 'completed' });
  assert.deepEqual(log, [{ x: 3200, z: 3202, level: 0 }]);
});

test(
  'sealed actions preserve interaction policy, choice snapshot and call cancellation',
  { skip },
  async (t) => {
    const file = await script(
      t,
      `export async function run(player) {
      const result = await player.chooseDialogue(2, new AbortController().signal, {page: 7, text: 'Make 1'});
      if (result.status !== 'completed') throw new Error('choice');
      const opened = await player.interact({id: 2}, 2, new AbortController().signal, {until: 'main-interface-changed'});
      if (opened.status !== 'completed') throw new Error('interface');
      const composite = await player.interact({id: 1}, 1, new AbortController().signal, {until:'location-changed', approach:false, continueLevelUp:'woodcutting', guard:{messageAfter:0}});
      if (composite.status !== 'completed') throw new Error('composite');
      const c = new AbortController();
      const waiting = player.interact({id: 1}, 1, c.signal, {until: 'location-changed'});
      c.abort();
      if ((await waiting).reason !== 'cancelled') throw new Error('cancel');
    }`,
    );
    const calls = [];
    const player = {
      ...fakePlayer(),
      chooseDialogue: async (number, signal, expected) => {
        assert.ok(signal instanceof AbortSignal);
        calls.push({ number, expected });
        return { status: 'completed' };
      },
      interact: async (target, option, signal, policy) => {
        calls.push({ target, option, policy });
        if (policy.until === 'main-interface-changed' || policy.continueLevelUp)
          return { status: 'completed' };
        if (!signal.aborted)
          await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        return { status: 'unknown', reason: 'cancelled' };
      },
    };
    assert.deepEqual(await runSealedScript({ scriptPath: file, player }), {
      status: 'finished',
      reason: 'completed',
    });
    assert.deepEqual(calls, [
      { number: 2, expected: { page: 7, text: 'Make 1' } },
      { target: { id: 2 }, option: 2, policy: { until: 'main-interface-changed' } },
      {
        target: { id: 1 },
        option: 1,
        policy: {
          until: 'location-changed',
          approach: false,
          continueLevelUp: 'woodcutting',
          guard: { messageAfter: 0 },
        },
      },
      { target: { id: 1 }, option: 1, policy: { until: 'location-changed' } },
    ]);
  },
);

test('sealed stale death snapshot is refused by the host before sending', { skip }, async (t) => {
  const file = await script(
    t,
    `export async function run(player, signal) {
    const before = player.messages(0);
    if (before.messages.some(m => m.text === 'Oh dear you are dead!')) throw new Error('bad baseline');
    const result = await player.interact({ id: 1, name: 'Tree', tile: {x:3230,z:3230,level:0}, options:[{number:1,label:'Chop down'}] }, 1, signal,
      { until:'location-changed', approach:false, guard:{messageAfter:0} });
    if (result.reason !== 'guard-death-observed' || result.requestSent !== false) throw new Error('guard failed');
  }`,
  );
  const evidence = new GameEvidence();
  const regions = [-1, 0, 1].flatMap((dx) =>
    [-1, 0, 1].map((dz) => ({
      dx,
      dz,
      flags: new Uint8Array(4 * 4096),
      placements:
        dx === 0 && dz === 0 ? [{ id: 1, x: 30, z: 30, level: 0, shape: 10, rotation: 0 }] : [],
    })),
  );
  const assets = {
    origin: { x: 3200, z: 3200 },
    regions,
    definitions: new Map([[1, { width: 1, length: 1, blockwalk: true, active: true }]]),
    labels: new Map([[1, { name: 'Tree', options: ['Chop down', null, null, null, null] }]]),
    maximumFootprint: 1,
  };
  const resets = Array.from({ length: 7 }, (_, x) =>
    Array.from({ length: 7 }, (_, z) => ({
      kind: 'reset',
      zone: { x: 3224 + (x - 3) * 8, z: 3224 + (z - 3) * 8, level: 0 },
    })),
  ).flat();
  const journal = {
    status: 'available',
    origin: { x: 3184, z: 3184 },
    centerZone: { x: 3224, z: 3224 },
    level: 0,
    events: [...resets, { kind: 'player-update-boundary' }],
  };
  let sent = 0;
  const host = new HostInteraction(
    { staticAssets: assets },
    {
      position: () => ({ status: 'known', tile: { x: 3226, z: 3230, level: 0 } }),
      sceneJournal: () => journal,
      evidence,
      scene: () => ({
        origin: { x: 3200, z: 3200 },
        level: 0,
        grid: { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) },
        ticket: { isCurrent: () => true },
      }),
      hasUnresolvedMovement: () => false,
      send: async () => {
        sent++;
      },
    },
  );
  const player = {
    ...fakePlayer(),
    messages: () => ({ status: 'known', messages: [], missed: false }),
    interact: async (...args) => {
      evidence.apply({
        name: 'MESSAGE_GAME',
        payload: Uint8Array.from(Buffer.from('Oh dear you are dead!\n')),
      });
      return host.interact(...args);
    },
  };
  const wrapped = withLocalJourney({ session: {}, player }).player;
  assert.deepEqual(
    await runSealedScript({ scriptPath: file, player: wrapped, limits: { deadlineMs: 5000 } }),
    {
      status: 'finished',
      reason: 'completed',
    },
  );
  assert.equal(sent, 0);
});

test('sealed stale death snapshot is refused before item use', { skip }, async (t) => {
  const file = await script(
    t,
    `export async function run(player, signal) {
    if (player.messages(0).messages.length !== 0) throw new Error('baseline');
    const outcome = await player.useInventoryOnInventory({slot:0,item:1}, {slot:1,item:2}, signal, {messageAfter:0});
    if (outcome.reason !== 'guard-death-observed' || outcome.requestSent !== false) throw new Error('guard');
  }`,
  );
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(archive(layer(100, [101, 104]), label(101), label(104, 6))),
  );
  tracker.apply({ name: 'IF_SETTAB', payload: Uint8Array.from([0, 1, 0]) });
  const evidence = new GameEvidence();
  let sent = 0;
  const host = new HostDialogue(
    {
      npcs: () => ({ status: 'known', npcs: [] }),
      inventory: () => ({
        status: 'known',
        slots: [
          { slot: 0, item: 1, count: 1 },
          { slot: 1, item: 2, count: 1 },
        ],
      }),
      messages: (after) => evidence.messages(after),
      hasUnresolvedMovement: () => false,
      send: async () => {
        sent++;
      },
    },
    tracker,
  );
  const player = {
    ...fakePlayer(),
    messages: () => ({ status: 'known', messages: [], missed: false }),
    useInventoryOnInventory: async (...args) => {
      evidence.apply({
        name: 'MESSAGE_GAME',
        payload: Uint8Array.from(Buffer.from('Oh dear you are dead!\n')),
      });
      return host.useInventoryOnInventory(...args);
    },
  };
  assert.deepEqual(
    await runSealedScript({ scriptPath: file, player, limits: { deadlineMs: 5000 } }),
    { status: 'finished', reason: 'completed' },
  );
  assert.equal(sent, 0);
});

test(
  'sealed scripts can navigate, inspect progress and await cancellation',
  { skip },
  async (t) => {
    const file = await script(
      t,
      `export async function run(player, signal) {
      const navigating = player.navigateTo({x:3201,z:3200,level:0}, signal);
      await new Promise(resolve => setTimeout(resolve, 250));
      const progress = player.navigationProgress(1);
      if (progress.status !== 'available' || progress.events.length !== 1 || progress.events[0].seq !== 2) throw new Error('progress');
      if (await player.cancelNavigation() !== true) throw new Error('cancel');
      if ((await navigating).status !== 'cancelled') throw new Error('outcome');
    }`,
    );
    let resolveJourney;
    let active = false;
    const player = {
      ...fakePlayer(),
      navigateTo: async (destination, signal) => {
        assert.deepEqual(destination, { x: 3201, z: 3200, level: 0 });
        assert.ok(signal instanceof AbortSignal);
        active = true;
        return new Promise((resolve) => {
          resolveJourney = resolve;
        });
      },
      navigationProgress: () =>
        active
          ? { status: 'available', events: [{ seq: 1 }, { seq: 2 }], missed: false, result: null }
          : { status: 'unavailable' },
      cancelNavigation: async () => {
        if (!active) return false;
        active = false;
        resolveJourney({ status: 'cancelled', reason: 'cancelled' });
        return true;
      },
    };
    assert.deepEqual(await runSealedScript({ scriptPath: file, player }), {
      status: 'finished',
      reason: 'completed',
    });
  },
);

test(
  'a sealed deadline bounds observation but waits for uncertain action settlement',
  { skip },
  async (t) => {
    const file = await script(
      t,
      `export async function run(player, signal) {
      await player.interact({id:1}, 1, signal, {until:'location-changed'});
    }`,
    );
    let release;
    let started;
    let observedSignal;
    const actionStarted = new Promise((resolve) => {
      started = resolve;
    });
    const player = {
      ...fakePlayer(),
      interact: async (_target, _option, signal) => {
        observedSignal = signal;
        started();
        if (!signal.aborted)
          await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        await new Promise((resolve) => {
          release = resolve;
        });
        return { status: 'unknown', reason: 'deadline-or-cancellation', requestSent: true };
      },
    };
    let finished = false;
    const running = runSealedScript({
      scriptPath: file,
      player,
      limits: { actionTimeoutMs: 30, deadlineMs: 500 },
    }).then((result) => {
      finished = true;
      return result;
    });
    await actionStarted;
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(
      observedSignal.aborted,
      false,
      'the ordinary action timeout does not stop observation',
    );
    if (!observedSignal.aborted)
      await new Promise((resolve) =>
        observedSignal.addEventListener('abort', resolve, { once: true }),
      );
    assert.equal(finished, false, 'the runner waits for the host to settle the unknown outcome');
    release();
    assert.deepEqual(await running, { status: 'killed', reason: 'DEADLINE' });
  },
);

test(
  'a deadline preserves sent-interaction recovery and refuses replacement scripts',
  { skip },
  async (t) => {
    const file = await script(
      t,
      `export async function run(player, signal) {
    await player.interact({id: 1}, 1, signal, {until: 'location-changed'});
  }`,
    );
    const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-wall-recovery-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const store = createRecoveryStore(directory);
    const run = '00000000-0000-4000-8000-000000000001';
    const action = '00000000-0000-4000-8000-000000000002';
    store.reserve('test', run);
    let recoveryBlocked = false;
    let sends = 0;
    const player = {
      ...fakePlayer(),
      interact: async (_target, _option, signal) => {
        store.beginInteraction('test', run, action, 'location');
        sends++;
        if (!signal.aborted)
          await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        const outcome = {
          status: 'unknown',
          reason: 'deadline-or-cancellation',
          requestSent: true,
        };
        recoveryBlocked = !store.finishInteraction('test', run, action, outcome);
        return outcome;
      },
    };
    const runner = createScriptRunner({
      player,
      canStart: () => !recoveryBlocked,
      load: async () => ({
        source: '// test',
        run: (wrapped, signal) =>
          runSealedScript({
            scriptPath: file,
            player: wrapped,
            signal,
            limits: { deadlineMs: 300 },
          }),
      }),
      notify: () => {},
      signal: new AbortController().signal,
    });
    const initial = await runner.start('first');
    await initial.done;
    assert.equal(sends, 1, 'aborting the observation sends no game cancellation');
    assert.deepEqual(store.read('test').pending, [
      { id: action, kind: 'interact', category: 'location' },
    ]);
    await assert.rejects(runner.start('replacement'), /ACTION_RECOVERY_REQUIRED/);
    assert.throws(
      () => store.reserve('test', '00000000-0000-4000-8000-000000000003'),
      /RECOVERY_REQUIRED/,
    );
  },
);

test(
  'validated admission with a simulated recovery gate preserves an uncertain interaction',
  { skip },
  async (t) => {
    const source = await formatScriptSource(`/** Runs. */
export async function run(player, signal) {
  await player.interact({ id: 1 }, 1, signal, { until: 'location-changed' });
}`);
    const file = await script(t, source);
    const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-wall-validated-recovery-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const store = createRecoveryStore(directory);
    const run = '00000000-0000-4000-8000-000000000001';
    const action = '00000000-0000-4000-8000-000000000002';
    store.reserve('test', run);
    let recoveryBlocked = false;
    let sends = 0;
    const player = {
      ...fakePlayer(),
      interact: async (_target, _option, signal) => {
        store.beginInteraction('test', run, action, 'location');
        sends++;
        if (!signal.aborted)
          await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        const outcome = {
          status: 'unknown',
          reason: 'deadline-or-cancellation',
          requestSent: true,
        };
        recoveryBlocked = !store.finishInteraction('test', run, action, outcome);
        return outcome;
      },
    };
    const runner = createScriptRunner({
      player,
      canStart: () => !recoveryBlocked,
      load: async () => ({
        source,
        run: (wrapped, signal) =>
          runValidatedSealedScript({
            scriptPath: file,
            player: wrapped,
            signal,
            limits: { deadlineMs: 300 },
          }),
      }),
      notify: () => {},
      signal: new AbortController().signal,
    });
    const initial = await runner.start('first');
    await initial.done;
    assert.equal(sends, 1);
    assert.deepEqual(createRecoveryStore(directory).read('test').pending, [
      { id: action, kind: 'interact', category: 'location' },
    ]);
    await assert.rejects(runner.start('replacement'), /ACTION_RECOVERY_REQUIRED/);
    assert.throws(
      () => store.reserve('test', '00000000-0000-4000-8000-000000000003'),
      /RECOVERY_REQUIRED/,
    );
  },
);

test('owner cancellation aborts observation before a sealed deadline', { skip }, async (t) => {
  const file = await script(
    t,
    `export async function run(player, signal) {
      await player.interact({id:1}, 1, signal, {until:'location-changed'});
    }`,
  );
  let started;
  let aborted = false;
  const actionStarted = new Promise((resolve) => {
    started = resolve;
  });
  const player = {
    ...fakePlayer(),
    interact: async (_target, _option, signal) => {
      started();
      if (!signal.aborted)
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      aborted = signal.aborted;
      return { status: 'unknown', reason: 'cancelled' };
    },
  };
  const owner = new AbortController();
  const running = runSealedScript({
    scriptPath: file,
    player,
    signal: owner.signal,
    limits: { deadlineMs: 10000 },
  });
  await actionStarted;
  assert.equal(aborted, false);
  owner.abort();
  assert.deepEqual(await running, { status: 'cancelled', reason: 'cancelled' });
  assert.equal(aborted, true);
});

test('the unchanged arrow-shaft sample fletches through the wall', { skip }, async () => {
  const item = (slot, name, count = 1) => ({ slot, item: slot + 1, name, count });
  let made = false;
  const calls = [];
  const player = {
    ...fakePlayer(),
    inventory: () => ({
      backpack: {
        status: 'known',
        slots: made
          ? [item(1, 'Knife'), item(2, 'Arrow shaft', 105)]
          : [item(1, 'Knife'), item(2, 'Logs'), item(3, 'Arrow shaft', 90)],
      },
    }),
    messages: () => ({ status: 'known', missed: false, messages: [] }),
    dialogue: () => ({
      status: 'known',
      page: { page: 7, choices: [{ number: 2, text: '15 Arrow Shafts' }] },
    }),
    useInventoryOnInventory: async () => {
      calls.push('use');
      return { status: 'completed' };
    },
    chooseDialogue: async (_number, _signal, expected) => {
      calls.push(expected);
      made = true;
      return { status: 'completed' };
    },
  };
  const scriptPath = path.resolve('tools/headless-client/scripts/skilling/makeArrowshafts.mjs');
  assert.deepEqual(await runSealedScript({ scriptPath, player }), {
    status: 'finished',
    reason: 'completed',
    value: { status: 'success', message: 'Finished: 105 arrow shafts observed.' },
  });
  assert.deepEqual(calls, ['use', { page: 7, text: '15 Arrow Shafts' }]);
});

test('sealed action results follow an immediate refreshed observation', { skip }, async (t) => {
  const file = await script(
    t,
    `export async function run(player, signal) {
    await player.walkTo({x:1,z:1,level:0}, signal);
    if (player.position().tile.x !== 2) throw new Error('stale view');
  }`,
  );
  let x = 1;
  const player = {
    ...fakePlayer(),
    position: () => ({ status: 'known', tile: { x, z: 1, level: 0 } }),
    walkTo: async () => {
      x = 2;
      return { status: 'completed' };
    },
  };
  assert.deepEqual(
    await runSealedScript({
      scriptPath: file,
      player,
      limits: { viewIntervalMs: 10000 },
    }),
    { status: 'finished', reason: 'completed' },
  );
});

test(
  'sealed scrolling refreshes the real host container view and sends no packet',
  { skip },
  async (t) => {
    const file = await script(
      t,
      `export async function run(player) {
    if (player.containers().containers[0].slots[0].slot !== 0) throw new Error('initial');
    if (await player.scrollContainer(3, 40) !== 40) throw new Error('scroll');
    const view = player.containers().containers[0];
    if (view.scroll.offset !== 40 || view.slots[0].slot !== 3) throw new Error('stale');
    if (await player.scrollContainer(99, 5) !== null) throw new Error('fabricated');
    if (await player.scrollContainer(3, 65535) !== 142) throw new Error('clamp');
  }`,
    );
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
    tracker.apply({ name: 'IF_SETTAB', payload: Uint8Array.from([0, 1, 0]) });
    tracker.apply({ name: 'IF_OPENMAIN', payload: Uint8Array.from([0, 1]) });
    let sends = 0;
    const host = new HostDialogue(
      {
        container: () => ({
          status: 'known',
          slots: [
            { slot: 0, item: 100, count: 7 },
            { slot: 3, item: 101, count: 2 },
          ],
        }),
        send: async () => {
          sends++;
        },
      },
      tracker,
    );
    const player = {
      ...fakePlayer(),
      containers: () => host.containers(),
      scrollContainer: (component, offset) => host.scrollContainer(component, offset),
    };
    assert.deepEqual(
      await runSealedScript({ scriptPath: file, player, limits: { viewIntervalMs: 10000 } }),
      { status: 'finished', reason: 'completed' },
    );
    assert.equal(sends, 0);
  },
);

test('sealed scroll preserves host refusal and consumes the action quota', { skip }, async (t) => {
  const file = await script(
    t,
    `export async function run(player) {
    if (await player.scrollContainer(3, 1) !== null) throw new Error('refusal');
    await player.scrollContainer(3, 2);
  }`,
  );
  let calls = 0;
  const player = {
    ...fakePlayer(),
    containers: () => ({ containers: [{ component: 3 }] }),
    scrollContainer: () => {
      calls++;
      return null;
    },
  };
  assert.deepEqual(await runSealedScript({ scriptPath: file, player, limits: { totalCalls: 1 } }), {
    status: 'killed',
    reason: 'QUOTA_EXCEEDED',
  });
  assert.equal(calls, 1);
});

test('sealed scroll rejects malformed IPC and requires a host grant', { skip }, async (t) => {
  for (const args of [
    [-1, 0],
    [3, -1],
    [3, 1.5],
    [3, 65536],
    [65536, 0],
    [3, null],
    [3, 0, {}],
    [3],
  ]) {
    const file = await script(
      t,
      `export async function run() {
      process.stdout.write(JSON.stringify({t:'call',id:1,method:'scrollContainer',args:${JSON.stringify(args)}}) + '\\n');
      await new Promise(() => {});
    }`,
    );
    let calls = 0;
    const player = {
      ...fakePlayer(),
      containers: () => ({ containers: [{ component: 3 }] }),
      scrollContainer: () => {
        calls++;
        return 0;
      },
    };
    assert.deepEqual(await runSealedScript({ scriptPath: file, player }), {
      status: 'killed',
      reason: 'INVALID_REQUEST',
    });
    assert.equal(calls, 0);
  }
  const file = await script(
    t,
    `export async function run(player) {
    if ('scrollContainer' in player) throw new Error('unexpected grant');
    process.stdout.write(JSON.stringify({t:'call',id:1,method:'scrollContainer',args:[3,0]}) + '\\n');
    await new Promise(() => {});
  }`,
  );
  assert.deepEqual(await runSealedScript({ scriptPath: file, player: fakePlayer() }), {
    status: 'killed',
    reason: 'INVALID_REQUEST',
  });
});

test('sealed NPC actions preserve a validated interface-change criterion', { skip }, async (t) => {
  const file = await script(
    t,
    `export async function run(player, signal) {
    const result = await player.interactNpc({index: 9, type: 5}, 2, signal, {until: 'main-interface-changed'});
    if (result.reason !== 'main-interface-changed') throw new Error('outcome');
  }`,
  );
  const calls = [];
  const player = {
    ...fakePlayer(),
    interactNpc: async (target, option, signal, policy) => {
      assert.ok(signal instanceof AbortSignal);
      calls.push({ target, option, policy });
      return { status: 'completed', reason: 'main-interface-changed' };
    },
  };
  assert.deepEqual(await runSealedScript({ scriptPath: file, player }), {
    status: 'finished',
    reason: 'completed',
  });
  assert.deepEqual(calls, [
    {
      target: { index: 9, type: 5 },
      option: 2,
      policy: { until: 'main-interface-changed' },
    },
  ]);
});

test('sealed item-on-item requests receive the host-owned signal', { skip }, async (t) => {
  const file = await script(
    t,
    `export async function run(player, signal) {
    const result = await player.useInventoryOnInventory({slot:1,item:2}, {slot:3,item:4}, signal);
    if (result.status !== 'completed') throw new Error('bad result');
  }`,
  );
  const calls = [];
  const player = {
    ...fakePlayer(),
    useInventoryOnInventory: async (source, target, signal) => {
      assert.ok(signal instanceof AbortSignal);
      calls.push([source, target]);
      return { status: 'completed' };
    },
  };
  assert.deepEqual(await runSealedScript({ scriptPath: file, player }), {
    status: 'finished',
    reason: 'completed',
  });
  assert.deepEqual(calls, [
    [
      { slot: 1, item: 2 },
      { slot: 3, item: 4 },
    ],
  ]);
});

test(
  'sealed run-mode requests receive the host-owned signal and one validated mode',
  { skip },
  async (t) => {
    const file = await script(
      t,
      `export async function run(player, signal) {
    const result = await player.setRunMode('run', signal);
    if (result.status !== 'completed') throw new Error('bad result');
  }`,
    );
    const calls = [];
    const player = {
      ...fakePlayer(),
      setRunMode: async (mode, signal) => {
        assert.ok(signal instanceof AbortSignal);
        calls.push(mode);
        return { status: 'completed' };
      },
    };
    assert.deepEqual(await runSealedScript({ scriptPath: file, player }), {
      status: 'finished',
      reason: 'completed',
    });
    assert.deepEqual(calls, ['run']);
  },
);

test('a committed sample runs unchanged and stops on cancellation', { skip }, async () => {
  assert.equal(typeof walkLoop, 'function');
  const log = [];
  const controller = new AbortController();
  const file = new URL(
    '../../tools/headless-client/scripts/navigation/walk-loop.mjs',
    import.meta.url,
  );
  const player = fakePlayer(log);
  const running = runSealedScript({
    scriptPath: file.pathname,
    player,
    signal: controller.signal,
    limits: { viewIntervalMs: 20 },
  });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  controller.abort();
  const result = await running;
  assert.ok(['finished', 'cancelled', 'failed'].includes(result.status));
  assert.ok(log.length >= 1);
});

test(
  'a script cannot reach files, secrets, sockets, processes or the host',
  { skip },
  async (t) => {
    const server = net.createServer((socket) => socket.destroy());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    let reached = false;
    server.on('connection', () => {
      reached = true;
    });
    process.env.RUNEHIVE_WALL_TEST_SECRET = 'do-not-leak';
    t.after(() => {
      delete process.env.RUNEHIVE_WALL_TEST_SECRET;
    });
    const file = await script(
      t,
      `import fs from 'node:fs';
    import net from 'node:net';
    import cp from 'node:child_process';
    export async function run() {
      const escaped = [];
      const attempt = async (name, fn) => { try { await fn(); escaped.push(name); } catch {} };
      await attempt('repo', () => fs.readdirSync(${JSON.stringify(process.cwd())}));
      await attempt('home', () => fs.readdirSync('/home'));
      await attempt('write', () => fs.writeFileSync('/escape', 'x'));
      await attempt('spawn', () => cp.execFileSync('/usr/bin/id'));
      await attempt('kill', () => process.kill(${process.pid}, 0));
      await attempt('socket', () => new Promise((resolve, reject) => {
        const s = net.connect({ host: '127.0.0.1', port: ${server.address().port} }, () => resolve());
        s.on('error', reject);
        setTimeout(() => reject(new Error('t')), 800).unref();
      }));
      if (process.env.RUNEHIVE_WALL_TEST_SECRET) escaped.push('env');
      if (escaped.length) throw new Error('escaped:' + escaped.join(','));
    }`,
    );
    const result = await runSealedScript({
      scriptPath: file,
      player: fakePlayer(),
      signal: new AbortController().signal,
    });
    assert.deepEqual(result, { status: 'finished', reason: 'completed' });
    assert.equal(reached, false);
  },
);

test(
  'exhaustion is contained: busy loop, memory, message flood and call flood',
  { skip },
  async (t) => {
    const player = fakePlayer();
    const run = async (code, limits) =>
      runSealedScript({
        scriptPath: await script(t, code),
        player,
        signal: new AbortController().signal,
        limits,
      });
    assert.deepEqual(await run('export async function run() { for (;;); }', { deadlineMs: 800 }), {
      status: 'killed',
      reason: 'DEADLINE',
    });
    const memory = await run(
      'export async function run() { const keep = []; for (;;) keep.push(new Array(1e6).fill(1)); }',
      { memoryMb: 48, deadlineMs: 20000 },
    );
    assert.equal(memory.status, 'killed');
    assert.notEqual(memory.reason, 'DEADLINE');
    assert.deepEqual(
      await run(
        `export async function run() { process.stdout.write('x'.repeat(200000)); await new Promise(() => {}); }`,
        { deadlineMs: 20000 },
      ),
      { status: 'killed', reason: 'MESSAGE_TOO_LARGE' },
    );
    assert.deepEqual(
      await run(
        `export async function run(p) { for (let i = 0; i < 100; i++) p.walkTo({ x: 1, z: 1, level: 0 }); await new Promise(() => {}); }`,
        { deadlineMs: 20000 },
      ),
      { status: 'killed', reason: 'QUOTA_EXCEEDED' },
    );
  },
);

test('refuses to run when the wall is unavailable', async () => {
  // Without bwrap the host must refuse rather than fall back to an unsealed run.
  if (supported.ok) return;
  await assert.rejects(
    runSealedScript({ scriptPath: import.meta.filename, player: fakePlayer(), signal: undefined }),
  );
});

test('sealed external memory is bounded by an operating-system limit', { skip }, async (t) => {
  const file = await script(
    t,
    `export async function run(player, signal) {
    await player.say('allocation-started', signal);
    const buffers = [];
    try {
      for (let i = 0; i < 128; i++) {
        const bytes = new Uint8Array(16 * 1024 * 1024);
        bytes.fill(1, 0, 1024 * 1024);
        buffers.push(bytes);
      }
    } catch { return { status: 'warning', message: 'allocation-bounded' }; }
    return { status: 'warning', message: 'allocation-unbounded' };
  }`,
  );
  const calls = [];
  const player = {
    ...fakePlayer(),
    say: async (message) => {
      calls.push(message);
      return {};
    },
  };
  const result = await runSealedScript({
    scriptPath: file,
    player,
    limits: { deadlineMs: 10000 },
  });
  assert.deepEqual(calls, ['allocation-started']);
  assert.equal(result.status, 'finished');
  assert.equal(result.value?.message, 'allocation-bounded');
});

test('a child that stops reading cannot accumulate unbounded host output', { skip }, async (t) => {
  const file = await script(
    t,
    `export async function run() { process.stdin.pause(); setInterval(() => {}, 1000); await new Promise(() => {}); }`,
  );
  let sequence = 0;
  const player = {
    ...fakePlayer(),
    position: () => ({ value: 'x'.repeat(400000), sequence: sequence++ }),
  };
  assert.deepEqual(
    await runSealedScript({
      scriptPath: file,
      player,
      limits: { deadlineMs: 10000, viewIntervalMs: 1 },
    }),
    { status: 'killed', reason: 'HOST_BACKPRESSURE' },
  );
});

test('sealed child message limits count UTF-8 bytes', { skip }, async (t) => {
  const file = await script(
    t,
    `export async function run() {
      process.stdout.write(JSON.stringify({t:'call',id:1,method:'walkTo',args:['é'.repeat(60)]}) + '\\n');
      await new Promise(() => {});
    }`,
  );
  assert.deepEqual(
    await runSealedScript({
      scriptPath: file,
      player: fakePlayer(),
      limits: { messageBytes: 128 },
    }),
    {
      status: 'killed',
      reason: 'MESSAGE_TOO_LARGE',
    },
  );
});

test(
  'sealed child cannot substitute an extra action argument for the host deadline',
  { skip },
  async (t) => {
    let calls = 0;
    const file = await script(
      t,
      `export async function run() {
      process.stdout.write(JSON.stringify({t:'call',id:1,method:'walkTo',args:[{x:1,z:1,level:0},{aborted:false}]}) + '\\n');
      await new Promise(() => {});
    }`,
    );
    const player = {
      ...fakePlayer(),
      walkTo: async () => {
        calls++;
      },
    };
    assert.deepEqual(await runSealedScript({ scriptPath: file, player }), {
      status: 'killed',
      reason: 'INVALID_REQUEST',
    });
    assert.equal(calls, 0);
  },
);

test('sealed child cannot smuggle forged optional action arguments', { skip }, async (t) => {
  for (const [method, args] of [
    ['interact', [{ id: 1 }, 1, { until: 'location-changed', aborted: false }]],
    ['chooseDialogue', [1, { page: 1, text: 'x', aborted: false }]],
    ['interact', [{ id: 1 }, 1, null]],
  ]) {
    const file = await script(
      t,
      `export async function run() {
        process.stdout.write(JSON.stringify(${JSON.stringify({ t: 'call', id: 1, method, args })}) + '\\n');
        await new Promise(() => {});
      }`,
    );
    let calls = 0;
    const player = {
      ...fakePlayer(),
      [method]: async () => {
        calls++;
      },
    };
    assert.deepEqual(await runSealedScript({ scriptPath: file, player }), {
      status: 'killed',
      reason: 'INVALID_REQUEST',
    });
    assert.equal(calls, 0);
  }
});

test(
  'sealed cancellation messages are subject to a separate protocol quota',
  { skip },
  async (t) => {
    const file = await script(
      t,
      `export async function run() {
      const call = JSON.stringify({t:'call',id:1,method:'walkTo',args:[{x:1,z:1,level:0}]});
      const cancel = JSON.stringify({t:'cancel',id:1});
      process.stdout.write(call + '\\n' + (cancel + '\\n').repeat(30));
      await new Promise(() => {});
    }`,
    );
    const player = {
      ...fakePlayer(),
      walkTo: async (_tile, signal) => {
        if (!signal.aborted)
          await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        return { status: 'unknown' };
      },
    };
    assert.deepEqual(
      await runSealedScript({
        scriptPath: file,
        player,
        limits: { messagesPerSecond: 10 },
      }),
      { status: 'killed', reason: 'MESSAGE_QUOTA_EXCEEDED' },
    );
  },
);

test('sealed child cannot issue an action after declaring completion', { skip }, async (t) => {
  const log = [];
  const file = await script(
    t,
    `export async function run() {
      process.stdout.write(JSON.stringify({t:'done',ok:true}) + '\\n' +
        JSON.stringify({t:'call',id:1,method:'walkTo',args:[{x:1,z:1,level:0}]}) + '\\n');
    }`,
  );
  const result = await runSealedScript({
    scriptPath: file,
    player: fakePlayer(log),
    signal: new AbortController().signal,
  });
  assert.deepEqual(result, { status: 'finished', reason: 'completed' });
  assert.deepEqual(log, [], 'a terminal message closes the action channel immediately');
});

test(
  'a terminal message with an unfinished action aborts it and fails closed',
  { skip },
  async (t) => {
    let aborted = false;
    const file = await script(
      t,
      `export async function run() {
      process.stdout.write(JSON.stringify({t:'call',id:1,method:'walkTo',args:[{x:1,z:1,level:0}]}) + '\\n' +
        JSON.stringify({t:'done',ok:true}) + '\\n');
    }`,
    );
    const player = {
      ...fakePlayer(),
      walkTo: async (tile, signal) => {
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        aborted = signal.aborted;
        return { status: 'unknown' };
      },
    };
    const result = await runSealedScript({ scriptPath: file, player });
    assert.deepEqual(result, { status: 'killed', reason: 'PENDING_ACTIONS' });
    assert.equal(aborted, true);
  },
);

test(
  'a cancelled child does not release the runner until its host action settles',
  { skip },
  async (t) => {
    let release;
    let started;
    const actionStarted = new Promise((resolve) => {
      started = resolve;
    });
    const file = await script(
      t,
      `export async function run(player) { await player.walkTo({x:1,z:1,level:0}); }`,
    );
    const player = {
      ...fakePlayer(),
      walkTo: () =>
        new Promise((resolve) => {
          release = resolve;
          started();
        }),
    };
    const controller = new AbortController();
    let finished = false;
    const running = runSealedScript({ scriptPath: file, player, signal: controller.signal }).then(
      (result) => {
        finished = true;
        return result;
      },
    );
    await actionStarted;
    controller.abort();
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(finished, false, 'cancellation does not establish that the host action stopped');
    release({ status: 'unknown' });
    assert.deepEqual(await running, { status: 'cancelled', reason: 'cancelled' });
  },
);

test(
  'an event reaches the script as a frozen copy and oversize events are refused',
  { skip },
  async (t) => {
    const file = await script(
      t,
      `export async function run(player, signal, event) {
      if (event.text !== 'hello' || !Object.isFrozen(event)) throw new Error('bad-event');
      try { event.text = 'x'; } catch {}
      if (event.text !== 'hello') throw new Error('mutated');
    }`,
    );
    const event = { text: 'hello', sender: 'Test' };
    const result = await runSealedScript({
      scriptPath: file,
      player: fakePlayer(),
      signal: new AbortController().signal,
      event,
    });
    assert.deepEqual(result, { status: 'finished', reason: 'completed' });
    await assert.rejects(
      runSealedScript({
        scriptPath: file,
        player: fakePlayer(),
        signal: new AbortController().signal,
        event: { text: 'x'.repeat(20000) },
      }),
      { message: 'INVALID_EVENT' },
    );
  },
);

test('sealed withdrawX forwards count and guard as one action', { skip }, async (t) => {
  const file = await script(
    t,
    `export async function run(player) {
    const result = await player.withdrawX({component:3,slot:0,item:100,option:3}, 4, new AbortController().signal, {messageAfter:0});
    if (result.status !== 'completed') throw new Error('withdraw');
  }`,
  );
  const calls = [];
  const player = {
    ...fakePlayer(),
    withdrawX: async (target, count, signal, guard) => {
      assert.ok(signal instanceof AbortSignal);
      calls.push({ target, count, guard });
      return { status: 'completed' };
    },
  };
  assert.deepEqual(await runSealedScript({ scriptPath: file, player }), {
    status: 'finished',
    reason: 'completed',
  });
  assert.deepEqual(calls, [
    {
      target: { component: 3, slot: 0, item: 100, option: 3 },
      count: 4,
      guard: { messageAfter: 0 },
    },
  ]);
});
