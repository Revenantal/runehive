import test from 'node:test';
import assert from 'node:assert/strict';
import { createActionGate } from '../../tools/headless-client/action-gate.mjs';
import { createEventScriptRunner } from '../../tools/headless-client/event-script-runner.mjs';
import {
  loadEventScriptCatalogue,
  eventScriptNames,
  eventScriptSlots,
  validateEventScript,
} from '../../tools/headless-client/event-script-catalogue.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A fake player whose public chat can be appended to and whose say calls are recorded. */
function fixture({ say } = {}) {
  const lines = [];
  const levels = [];
  const said = [];
  const player = {
    levelChanges: (after = 0) => ({
      status: 'known',
      missed: false,
      events: levels.filter((event) => event.seq > after),
    }),
    publicChat: (after = 0) => ({
      status: 'known',
      missed: false,
      messages: lines.filter((line) => line.seq > after),
    }),
    say:
      say ??
      (async (text) => {
        said.push(text);
        return { status: 'sent', reason: 'written', requestSent: true };
      }),
  };
  const say_ = (sender, text, local = false) =>
    lines.push({ seq: lines.length + 1, sender, local, text });
  const level_ = (skill, before, after) =>
    levels.push({
      seq: levels.length + 1,
      skill,
      name: 'woodcutting',
      before,
      after,
      experience: 83,
    });
  return { player, said, say_, level_ };
}

async function setup(options = {}) {
  const f = fixture(options);
  const gate = createActionGate({ settleMs: 200 });
  const events = [];
  const published = [];
  let clock = 1000000;
  const controller = new AbortController();
  const catalogue = options.catalogue ?? (await loadEventScriptCatalogue());
  const runner = createEventScriptRunner({
    player: f.player,
    gate,
    catalogue,
    selfName: 'Adrian',
    notify: (method, value) => (method === 'event' ? events : published).push(value),
    signal: controller.signal,
    now: () => clock,
    interval: 10,
    ...(options.load ? { load: options.load } : {}),
  });
  return {
    ...f,
    gate,
    events,
    published,
    runner,
    controller,
    advance: (ms) => (clock += ms),
    names: () => events.map((event) => event.name),
  };
}

test('the catalogue validates declared metadata and bounds it', async () => {
  assert.equal(eventScriptSlots, 8);
  const all = await loadEventScriptCatalogue();
  assert.deepEqual(
    all.map((item) => item.name),
    [...eventScriptNames],
  );
  const base = {
    label: 'x',
    description: 'y',
    priority: 'normal',
    trigger: { kind: 'public-chat-message' },
  };
  assert.equal(validateEventScript('a', base).maxActions, 10);
  const item = { ...base, trigger: { kind: 'inventory', item: 'Bones' } };
  assert.deepEqual(validateEventScript('a', item).trigger, { kind: 'inventory', item: 'Bones' });
  for (const bad of [{ kind: 'inventory' }, { kind: 'inventory', item: '<b>' }])
    assert.throws(() => validateEventScript('a', { ...base, trigger: bad }), {
      message: 'INVALID_PASSIVE',
    });
  for (const bad of [
    { ...base, priority: 'urgent' },
    { ...base, trigger: { kind: 'poll-everything' } },
    { ...base, maxActions: 500 },
    { ...base, label: '' },
    undefined,
  ])
    assert.throws(() => validateEventScript('a', bad), { message: 'INVALID_PASSIVE' });
});

test('level changes queue while an action is active and do not replay old events', async (t) => {
  const received = [];
  const def = validateEventScript('level.mjs', {
    label: 'Levels',
    description: '',
    priority: 'normal',
    trigger: { kind: 'skill-level-change' },
  });
  const f = await setup({
    catalogue: [def],
    load: async () => ({ run: async (_player, _signal, event) => received.push(event) }),
  });
  t.after(() => f.runner.stop());
  f.level_(8, 1, 2);
  await f.runner.equip('level.mjs');
  f.runner.tick();
  let release;
  const active = f.gate.runExclusive(
    { signal: f.controller.signal },
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  await sleep(10);
  f.level_(8, 2, 3);
  f.runner.tick();
  await sleep(20);
  assert.deepEqual(received, []);
  release();
  await active;
  f.runner.tick();
  await sleep(20);
  assert.equal(received.length, 1);
  assert.deepEqual([received[0].skill, received[0].before, received[0].after], [8, 2, 3]);
});

test('naming the character fires the reply, ignoring old and own lines', async (t) => {
  const f = await setup();
  t.after(() => f.runner.stop());
  f.say_('Old Timer', 'hey adrian');
  await f.runner.equip('chat/reply-when-named.mjs');
  f.runner.tick();
  await sleep(30);
  assert.deepEqual(f.said, [], 'lines said before it was equipped are ignored');
  f.say_('Test', 'hello ADRIAN how are you');
  f.runner.tick();
  await sleep(20);
  f.say_('Adrian', 'adrian adrian', true);
  f.say_('Bob', 'nothing to see');
  f.runner.tick();
  await sleep(20);
  f.say_('Eve', 'adriana is not me');
  f.runner.tick();
  await sleep(20);
  assert.deepEqual(f.said, ['Hi there, did you call?']);
  f.say_('Test', 'adrian again');
  f.runner.tick();
  await sleep(20);
  assert.equal(f.said.length, 2, 'no cooldown suppresses a second mention');
});

test('eight slots at most, unknown and duplicate equips are refused, unequip frees a slot', async () => {
  const catalogue = Array.from({ length: 9 }, (_, i) => ({
    name: `chat/p${i}.mjs`,
    label: `P${i}`,
    description: '',
    priority: 'normal',
    trigger: { kind: 'inventory', item: `Item ${i}` },
    cooldownMs: 0,
    keyCooldownMs: 0,
    maxRunMs: 1000,
    maxActions: 1,
  }));
  const f = await setup({ catalogue, load: async () => ({ run: async () => {} }) });
  for (let i = 0; i < 8; i++) await f.runner.equip(`chat/p${i}.mjs`);
  await assert.rejects(f.runner.equip('chat/p8.mjs'), { message: 'NO_FREE_SLOT' });
  await assert.rejects(f.runner.equip('chat/p0.mjs'), { message: 'EVENT_SCRIPT_ALREADY_EQUIPPED' });
  await assert.rejects(f.runner.equip('chat/missing.mjs'), { message: 'UNKNOWN_PASSIVE' });
  f.runner.unequip('chat/p0.mjs');
  await f.runner.equip('chat/p8.mjs');
  assert.throws(() => f.runner.unequip('chat/p0.mjs'), { message: 'EVENT_SCRIPT_NOT_EQUIPPED' });
  assert.equal(f.runner.view().items.filter((item) => item.equipped).length, 8);
});

test('a handler is limited to its action budget and its run time', async (t) => {
  const calls = [];
  const catalogue = [
    {
      name: 'chat/greedy.mjs',
      label: 'G',
      description: '',
      priority: 'normal',
      trigger: { kind: 'public-chat-message' },
      cooldownMs: 0,
      keyCooldownMs: 0,
      maxRunMs: 1000,
      maxActions: 2,
    },
  ];
  const f = await setup({
    catalogue,
    say: async (text) => {
      calls.push(text);
      return { status: 'sent', reason: 'written', requestSent: true };
    },
    load: async () => ({
      run: async (player, signal) => {
        const results = [];
        for (let i = 0; i < 5; i++) results.push(await player.say(`m${i}`, signal));
        assert.equal(results[2].reason, 'event-script-action-budget');
      },
    }),
  });
  t.after(() => f.runner.stop());
  await f.runner.equip('chat/greedy.mjs');
  f.runner.tick();
  f.say_('Test', 'adrian');
  f.runner.tick();
  await sleep(60);
  assert.deepEqual(calls, ['m0', 'm1']);
  assert.ok(f.names().includes('event-script-ended'));
});

test('a normal handler waits for the active action; an emergency preempts it', async () => {
  const order = [];
  const gate = createActionGate({ settleMs: 500 });
  let release;
  let slow = new Promise((resolve) => {
    release = resolve;
  });
  const player = gate.wrapActive({
    walkTo: async (tile, signal) => {
      order.push('walk-start');
      await Promise.race([
        slow,
        new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true })),
      ]);
      order.push(signal.aborted ? 'walk-aborted' : 'walk-done');
      return { status: 'unknown' };
    },
    say: async () => {
      order.push('active-say');
      return { status: 'sent' };
    },
  });
  const walking = player.walkTo({ x: 1, z: 1, level: 0 }, new AbortController().signal);
  await sleep(10);
  const normal = gate.runExclusive({ emergency: false }, async () => order.push('normal'));
  await sleep(30);
  assert.deepEqual(order, ['walk-start'], 'a normal handler waits for the in-flight action');
  release();
  await Promise.all([walking, normal]);
  assert.deepEqual(order, ['walk-start', 'walk-done', 'normal']);
  order.length = 0;
  slow = new Promise(() => {});
  const walking2 = player.walkTo({ x: 1, z: 1, level: 0 }, new AbortController().signal);
  await sleep(10);
  await gate.runExclusive({ emergency: true }, async () => order.push('emergency'));
  await walking2;
  assert.deepEqual(order, ['walk-start', 'walk-aborted', 'emergency']);
  // While a handler runs, the active script's next action waits for it.
  order.length = 0;
  const running = gate.runExclusive({ emergency: false }, async () => {
    order.push('handler-start');
    await sleep(40);
    order.push('handler-end');
  });
  await sleep(5);
  const waiting = player.say('x', new AbortController().signal);
  await Promise.all([running, waiting]);
  assert.deepEqual(order, ['handler-start', 'handler-end', 'active-say']);
});

test('only one equipped eventScript may watch the same trigger target', async () => {
  const mk = (name, trigger) => ({
    name,
    label: name,
    description: '',
    priority: 'emergency',
    trigger,
    cooldownMs: 0,
    keyCooldownMs: 0,
    maxRunMs: 1000,
    maxActions: 1,
  });
  const catalogue = [
    mk('inventory/a.mjs', { kind: 'inventory', item: 'Bones' }),
    mk('inventory/b.mjs', { kind: 'inventory', item: 'bones' }),
    mk('inventory/c.mjs', { kind: 'inventory', item: 'Logs' }),
    mk('chat/d.mjs', { kind: 'public-chat-message' }),
    mk('chat/e.mjs', { kind: 'public-chat-message' }),
  ];
  const f = await setup({ catalogue, load: async () => ({ run: async () => {} }) });
  await f.runner.equip('inventory/a.mjs');
  await assert.rejects(f.runner.equip('inventory/b.mjs'), { message: 'TRIGGER_TAKEN' });
  await f.runner.equip('inventory/c.mjs');
  await f.runner.equip('chat/d.mjs');
  await assert.rejects(f.runner.equip('chat/e.mjs'), { message: 'TRIGGER_TAKEN' });
  f.runner.unequip('inventory/a.mjs');
  await f.runner.equip('inventory/b.mjs');
  // Any number of emergency handlers may be equipped within the slots.
  assert.equal(f.runner.view().items.filter((entry) => entry.equipped).length, 3);
});

test('a gained item fires its handler once, after a baseline, and not for items already carried', async (t) => {
  const backpack = { status: 'known', slots: [{ slot: 0, item: 526, count: 2, name: 'Bones' }] };
  const handled = [];
  const f = await setup({
    load: async () => ({
      run: async (player, signal, event) => {
        handled.push({ item: event.item, delta: event.delta });
      },
    }),
  });
  f.player.inventory = () => ({ backpack });
  t.after(() => f.runner.stop());
  await f.runner.equip('inventory/bury-bones.mjs');
  f.runner.tick();
  await sleep(30);
  assert.deepEqual(handled, [], 'bones already carried are only a baseline');
  backpack.slots = [{ slot: 0, item: 526, count: 3, name: 'Bones' }];
  f.runner.tick();
  await sleep(40);
  assert.deepEqual(handled, [{ item: 'Bones', delta: 1 }]);
  backpack.slots = [
    { slot: 0, item: 526, count: 3, name: 'Bones' },
    { slot: 1, item: 1511, count: 1, name: 'Logs' },
  ];
  f.runner.tick();
  await sleep(30);
  assert.equal(handled.length, 1, 'other items do not fire it');
  backpack.slots = [{ slot: 0, item: 526, count: 1, name: null }];
  f.runner.tick();
  backpack.slots = [{ slot: 0, item: 526, count: 9, name: 'Bones' }];
  f.runner.tick();
  await sleep(30);
  assert.deepEqual(
    handled,
    [{ item: 'Bones', delta: 1 }],
    'an unreadable gap resets the baseline rather than inventing a change',
  );
  backpack.slots = [{ slot: 0, item: 526, count: 7, name: 'Bones' }];
  f.runner.tick();
  await sleep(30);
  assert.deepEqual(handled.at(-1), { item: 'Bones', delta: -2 }, 'losses are delivered too');
});

test('normal eventScript never overlaps an action that misses the settle deadline', async () => {
  const gate = createActionGate({ settleMs: 20 });
  let release;
  const player = gate.wrapActive({
    walkTo: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  const walking = player.walkTo({}, new AbortController().signal);
  let ran = false;
  const keepAlive = setTimeout(() => {}, 100);
  await assert.rejects(
    gate.runExclusive({ emergency: false }, async () => {
      ran = true;
    }),
    {
      message: 'ACTION_SETTLE_TIMEOUT',
    },
  );
  clearTimeout(keepAlive);
  assert.equal(ran, false);
  release({ status: 'unknown' });
  await walking;
});

test('generic chat delivers consecutive messages from the same sender', async (t) => {
  const received = [];
  const f = await setup({
    load: async () => ({ run: async (player, signal, event) => received.push(event.text) }),
  });
  t.after(() => f.runner.stop());
  await f.runner.equip('chat/reply-when-named.mjs');
  f.runner.tick();
  f.say_('Test', 'hello');
  f.say_('Test', 'how are you?');
  f.runner.tick();
  await sleep(20);
  f.runner.tick();
  await sleep(20);
  assert.deepEqual(received, ['hello', 'how are you?']);
});

test('cancelled or emergency handlers never run while an action remains in flight', async () => {
  const gate = createActionGate({ settleMs: 30 });
  let release;
  const player = gate.wrapActive({
    walkTo: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  const walking = player.walkTo({}, new AbortController().signal);
  const controller = new AbortController();
  let ran = false;
  const cancelled = gate.runExclusive({ emergency: false, signal: controller.signal }, async () => {
    ran = true;
  });
  controller.abort();
  await assert.rejects(cancelled, { message: 'ACTION_CANCELLED' });
  const keepAlive = setTimeout(() => {}, 100);
  await assert.rejects(
    gate.runExclusive({ emergency: true }, async () => {
      ran = true;
    }),
    {
      message: 'ACTION_SETTLE_TIMEOUT',
    },
  );
  clearTimeout(keepAlive);
  assert.equal(ran, false);
  release({ status: 'unknown' });
  await walking;
});

test('talkTo and devGive count as actions for active arbitration', async () => {
  for (const method of ['talkTo', 'devGive']) {
    const gate = createActionGate({ settleMs: 300 });
    let release;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    const order = [];
    const player = gate.wrapActive({
      [method]: async () => {
        order.push('action-start');
        await pending;
        order.push('action-end');
      },
    });
    const action = player[method]('target');
    const event = gate.runExclusive({ emergency: false }, async () => {
      order.push('event');
    });
    await sleep(20);
    assert.deepEqual(order, ['action-start']);
    release();
    await Promise.all([action, event]);
    assert.deepEqual(order, ['action-start', 'action-end', 'event']);
  }
});

test('event handler action budgets include talkTo and devGive', async (t) => {
  for (const method of ['talkTo', 'devGive']) {
    const calls = [];
    const f = fixture();
    f.player[method] = async () => {
      calls.push(method);
      return { status: 'sent' };
    };
    const gate = createActionGate();
    const events = [];
    const controller = new AbortController();
    const catalogue = [
      {
        name: 'chat/budget.mjs',
        label: 'Budget',
        description: '',
        priority: 'normal',
        trigger: { kind: 'public-chat-message' },
        maxRunMs: 1000,
        maxActions: 1,
      },
    ];
    const runner = createEventScriptRunner({
      player: f.player,
      gate,
      catalogue,
      selfName: 'Adrian',
      notify: (type, value) => {
        if (type === 'event') events.push(value);
      },
      signal: controller.signal,
      load: async () => ({
        run: async (player) => {
          await player[method]('first');
          const refused = await player[method]('second');
          assert.equal(refused.reason, 'event-script-action-budget');
        },
      }),
    });
    t.after(() => runner.stop());
    await runner.equip('chat/budget.mjs');
    runner.tick();
    f.say_('Test', 'hello');
    runner.tick();
    await sleep(30);
    assert.deepEqual(calls, [method]);
    assert.ok(events.some((event) => event.name === 'event-script-ended'));
  }
});

test('an emergency preempts a location interaction with a trailing completion policy', async () => {
  const gate = createActionGate({ settleMs: 500 });
  const policy = { until: 'location-changed' };
  let observed;
  const player = gate.wrapActive({
    interact: async (_target, _option, signal, receivedPolicy) => {
      observed = receivedPolicy;
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      return { status: 'unknown', reason: 'cancelled' };
    },
  });
  const action = player.interact({}, 1, new AbortController().signal, policy);
  await sleep(10);
  await gate.runExclusive({ emergency: true }, async () => {});
  assert.equal((await action).status, 'unknown');
  assert.equal(observed, policy);
});
