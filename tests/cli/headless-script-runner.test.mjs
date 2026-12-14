import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScriptRunner } from '../../tools/headless-client/script-runner.mjs';
import { loadSampleScript, scriptNames } from '../../tools/headless-client/script-catalogue.mjs';

/** A script that records its lifecycle and ends when aborted. */
function fakeScripts(log, { ignoreAbort = false } = {}) {
  return async (name) => {
    if (name === 'missing.mjs') throw new Error('UNKNOWN_SCRIPT');
    return {
      source: `// ${name}\n`,
      run: async (_player, signal) => {
        log.push(`run:${name}`);
        if (ignoreAbort) return new Promise(() => {});
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        log.push(`aborted:${name}`);
      },
    };
  };
}
function setup(options = {}) {
  const log = [];
  const notes = [];
  const parent = new AbortController();
  const runner = createScriptRunner({
    player: {},
    load: fakeScripts(log, options),
    notify: (method, value) => notes.push([method, value]),
    signal: parent.signal,
    graceMs: options.graceMs,
  });
  return { runner, log, notes, parent };
}
const names = (notes) =>
  notes.filter(([m]) => m === 'event').map(([, e]) => `${e.source}:${e.name}:${e.details.script}`);

test('starting a script shows it and records who asked', async () => {
  const { runner, notes } = setup();
  await runner.start('walk.mjs', 'viewer');
  assert.equal(runner.running(), 'walk.mjs');
  assert.deepEqual(notes[0], ['setScript', { name: 'walk.mjs', source: '// walk.mjs\n' }]);
  assert.deepEqual(names(notes), ['viewer:script-started:walk.mjs']);
  await runner.stop('viewer');
});

test('stopping aborts the script, clears it and leaves nothing running', async () => {
  const { runner, log, notes } = setup();
  await runner.start('walk.mjs', 'bot');
  assert.equal(await runner.stop('viewer'), true);
  assert.deepEqual(log, ['run:walk.mjs', 'aborted:walk.mjs']);
  assert.equal(runner.running(), null);
  assert.deepEqual(notes.filter(([m]) => m === 'setScript').at(-1), ['setScript', null]);
  assert.ok(names(notes).includes('viewer:script-stopped:walk.mjs'));
  assert.equal(await runner.stop('viewer'), false);
});

test('switching stops the old script fully before the new one starts', async () => {
  const { runner, log, notes } = setup();
  await runner.start('walk.mjs', 'bot');
  await runner.start('tree.mjs', 'viewer');
  assert.deepEqual(log, ['run:walk.mjs', 'aborted:walk.mjs', 'run:tree.mjs']);
  assert.deepEqual(
    names(notes).filter((n) => n.includes('stopped') || n.includes('started')),
    [
      'bot:script-started:walk.mjs',
      'viewer:script-stopped:walk.mjs',
      'viewer:script-started:tree.mjs',
    ],
  );
  await runner.stop('bot');
});

test('a recovery barrier raised while stopping prevents the replacement script', async () => {
  let recovery = false;
  const loaded = [];
  const runner = createScriptRunner({
    player: {},
    canStart: () => !recovery,
    load: async (name) => {
      loaded.push(name);
      return {
        source: '// test',
        run: async (_player, signal) => {
          await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
          recovery = true;
        },
      };
    },
    notify: () => {},
    signal: new AbortController().signal,
  });
  await runner.start('first.mjs');
  await assert.rejects(runner.start('second.mjs'), /ACTION_RECOVERY_REQUIRED/);
  assert.deepEqual(loaded, ['first.mjs']);
  assert.equal(runner.running(), null);
  await assert.rejects(runner.start('third.mjs'), /ACTION_RECOVERY_REQUIRED/);
  assert.deepEqual(loaded, ['first.mjs']);
});

test('overlapping requests are handled one after another', async () => {
  const { runner, log } = setup();
  await Promise.all([runner.start('walk.mjs'), runner.start('tree.mjs'), runner.stop()]);
  assert.deepEqual(log, ['run:walk.mjs', 'aborted:walk.mjs', 'run:tree.mjs', 'aborted:tree.mjs']);
  assert.equal(runner.running(), null);
});

test('a script that returns or throws is reported and clears the display', async () => {
  const notes = [];
  const runner = createScriptRunner({
    player: {},
    load: async (name) => ({
      source: '// x\n',
      run: async () => {
        if (name === 'tree.mjs') throw new Error('boom');
      },
    }),
    notify: (m, v) => notes.push([m, v]),
    signal: new AbortController().signal,
  });
  await (
    await runner.start('walk.mjs')
  ).done;
  await (
    await runner.start('tree.mjs')
  ).done;
  assert.deepEqual(names(notes), [
    'bot:script-started:walk.mjs',
    'bot:script-ended:walk.mjs',
    'bot:script-started:tree.mjs',
    'bot:script-failed:tree.mjs',
  ]);
  assert.equal(runner.running(), null);
});

test('a failure names only the known recovery gate and never echoes error text', async () => {
  const notes = [];
  // Three checks happen while starting; the fourth is inside the script's own task.
  const plan = [true, true, true, false, true, true, true, true];
  let checks = 0;
  const runner = createScriptRunner({
    player: {},
    load: async (name) => ({
      source: '// x\n',
      run: async () => {
        if (name === 'boom.mjs') throw new Error('secret text');
      },
    }),
    notify: (m, v) => notes.push([m, v]),
    signal: new AbortController().signal,
    canStart: () => plan[checks++],
  });
  await (
    await runner.start('gated.mjs')
  ).done;
  await (
    await runner.start('boom.mjs')
  ).done;
  const failures = notes
    .filter(([m, e]) => m === 'event' && e.name === 'script-failed')
    .map(([, e]) => e.details);
  assert.equal(failures[0].reason, 'action-recovery-required');
  assert.equal(failures[1].reason, undefined);
  assert.equal(JSON.stringify(failures).includes('secret'), false);
});

test('a script completion explanation is shown in its monitor event', async () => {
  const notes = [];
  const runner = createScriptRunner({
    player: {},
    load: async () => ({
      source: '// sample',
      run: async () => ({ status: 'warning', message: 'Backpack unknown' }),
    }),
    notify: (method, value) => notes.push([method, value]),
    signal: new AbortController().signal,
  });
  await (
    await runner.start('sample.mjs')
  ).done;
  const event = notes.find(
    ([method, value]) => method === 'event' && value.name === 'script-ended',
  )[1];
  assert.equal(event.level, 'warning');
  assert.equal(event.details.message, 'Backpack unknown');
});

test('an unknown script is refused and the running one is not disturbed', async () => {
  const { runner, log } = setup();
  await runner.start('walk.mjs');
  await assert.rejects(runner.start('missing.mjs', 'viewer'), /UNKNOWN_SCRIPT/);
  assert.equal(runner.running(), null, 'the old script was stopped before the load failed');
  assert.deepEqual(log, ['run:walk.mjs', 'aborted:walk.mjs']);
});

test('a script that ignores its stop signal blocks further starts instead of running two', async () => {
  const { runner, log, notes } = setup({ ignoreAbort: true, graceMs: 20 });
  await runner.start('walk.mjs');
  await assert.rejects(runner.stop(), /SCRIPT_DID_NOT_STOP/);
  await assert.rejects(runner.start('tree.mjs'), /SCRIPT_DID_NOT_STOP/);
  assert.deepEqual(log, ['run:walk.mjs']);
  assert.ok(names(notes).includes('bot:script-stop-timeout:walk.mjs'));
});

test('stopping the whole bot aborts the running script', async () => {
  const { runner, log, parent } = setup();
  await runner.start('walk.mjs');
  parent.abort();
  await runner.stop();
  assert.deepEqual(log, ['run:walk.mjs', 'aborted:walk.mjs']);
});

test('only committed sample scripts load', async () => {
  for (const name of scriptNames) {
    const loaded = await loadSampleScript(name);
    assert.equal(typeof loaded.run, 'function');
    assert.ok(loaded.source.length > 0);
  }
  for (const bad of ['../run.mjs', 'run.mjs', '', 'walk.mjs/../x', 5, undefined])
    await assert.rejects(loadSampleScript(bad), /UNKNOWN_SCRIPT/);
});

test('debugger snapshots stop with the script and failed setup does not prevent gameplay', async () => {
  const notes = [];
  const callbacks = [];
  let closed = 0;
  const runner = createScriptRunner({
    player: {},
    load: fakeScripts([]),
    signal: new AbortController().signal,
    notify: (method, value) => notes.push([method, value]),
    debug: async ({ onSnapshot }) => {
      callbacks.push(onSnapshot);
      return {
        close() {
          closed++;
        },
      };
    },
  });
  await runner.start('walk.mjs');
  callbacks[0]({ line: 1, locals: { start: 3 } });
  assert.equal(notes.at(-1)[1].variables, '{\n  "start": 3\n}');
  await runner.stop();
  const length = notes.length;
  callbacks[0]({ line: 1, locals: { start: 4 } });
  assert.equal(notes.length, length);
  assert.equal(closed, 1);

  const failed = createScriptRunner({
    player: {},
    load: fakeScripts([]),
    signal: new AbortController().signal,
    notify: (method, value) => notes.push([method, value]),
    debug: async () => {
      throw new Error('debugger unavailable');
    },
  });
  await failed.start('walk.mjs');
  assert.equal(failed.running(), 'walk.mjs');
  assert.ok(
    notes.some(([method, value]) => method === 'setDebug' && value.status === 'unavailable'),
  );
  await failed.stop();
});

test('abort during debugger setup does not start the script', async () => {
  const parent = new AbortController();
  const log = [];
  let finishSetup;
  const runner = createScriptRunner({
    player: {},
    load: fakeScripts(log),
    signal: parent.signal,
    notify() {},
    debug: () =>
      new Promise((resolve) => {
        finishSetup = resolve;
      }),
  });
  const starting = runner.start('walk.mjs');
  await new Promise((resolve) => setImmediate(resolve));
  parent.abort();
  finishSetup({ close() {} });
  await (
    await starting
  ).done;
  assert.deepEqual(log, []);
  assert.equal(runner.running(), null);
});

test('failed script-owned action cleanup prevents a replacement script', async () => {
  const notes = [];
  const runner = createScriptRunner({
    player: {},
    signal: new AbortController().signal,
    notify: (method, value) => notes.push([method, value]),
    load: async () => ({ source: '// fixture', run: async () => {} }),
    onScriptStop: async () => {
      throw new Error('unsettled');
    },
  });
  const started = await runner.start('first.mjs');
  await started.done;
  await assert.rejects(runner.start('second.mjs'), /SCRIPT_DID_NOT_STOP/);
  assert.ok(
    notes.some(([method, event]) => method === 'event' && event.name === 'script-cleanup-failed'),
  );
});

test('a cancelled script can report its warning progress before the stopped event', async () => {
  const notes = [];
  const runner = createScriptRunner({
    player: {},
    load: async () => ({
      source: '// test',
      run: async (_player, signal) => {
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
        return { status: 'warning', message: 'verified deposits 12/55' };
      },
    }),
    notify: (method, value) => notes.push([method, value]),
    signal: new AbortController().signal,
  });
  await runner.start('fill.mjs');
  await runner.stop('viewer');
  const events = notes.filter(([method]) => method === 'event').map(([, event]) => event);
  const ended = events.find((event) => event.name === 'script-ended');
  assert.equal(ended.details.message, 'verified deposits 12/55');
  assert.equal(ended.level, 'warning');
  assert.ok(events.indexOf(ended) < events.findIndex((event) => event.name === 'script-stopped'));
});
