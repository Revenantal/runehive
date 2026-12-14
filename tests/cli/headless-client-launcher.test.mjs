import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HostInteraction } from '../../packages/headless-client/src/session/host-interaction.ts';
import { GameEvidence } from '../../packages/headless-client/src/state/evidence.ts';
import { createRecoveryStore } from '../../tools/bot-service/recovery-store.mjs';
import {
  runSealedScript,
  runValidatedSealedScript,
  wallSupported,
} from '../../tools/script-wall/wall.mjs';
import { formatScriptSource } from '../../tools/headless-client/script-validation.mjs';
import { runFormalClient } from '../../tools/headless-client/run.mjs';
import { parseBotArguments } from '../../tools/headless-client/bot-arguments.mjs';

/** Supplies a synthetic host without connecting to a game server. */
function fixture(attachment) {
  const calls = [];
  const player = { position: () => ({ status: 'known', tile: { x: 1, z: 2, level: 0 } }) };
  const base = { close: () => calls.push('transport-close') };
  const wrapped = { close: () => calls.push('wrapped-close') };
  const session = {
    player,
    requestLogout: async () => {
      calls.push('logout');
      return { status: 'unknown' };
    },
    close: () => calls.push('session-close'),
    keepAlive: async () => {},
    prepareWalking: async () => ({ status: 'ready' }),
    drainEvidence: () => [],
    sendHumanInput: async (packets) => {
      calls.push(`human-input:${packets.length}`);
      return { status: 'sent' };
    },
  };
  const services = {
    fetcher: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array(40).buffer }),
    connect: () => {
      calls.push('connect');
      return {};
    },
    makeTransport: () => base,
    openSession: async (transport) => {
      calls.push(
        transport === base
          ? 'open-base'
          : transport === wrapped
            ? 'open-wrapped'
            : 'open-unexpected',
      );
      return { status: 'accepted', session };
    },
    runScript: async (given, signal) => {
      assert.deepEqual(given.position(), player.position());
      assert.ok(signal instanceof AbortSignal);
      calls.push('script');
      // A monitored bot stays logged in until the host stops it, as an interrupt would.
      process.emit('SIGINT');
    },
    startAttachment: async () => {
      calls.push('attach');
      if (attachment === 'fail') throw new Error('unavailable');
      return attachment({ calls, wrapped });
    },
  };
  return { services, calls };
}

test('formal bot runs without importing or starting a monitor by default', async () => {
  const { services, calls } = fixture(() => {
    throw new Error('unexpected monitor');
  });
  await runFormalClient({ env: { RUNEHIVE_MONITOR_PORT: 'invalid' }, services });
  assert.deepEqual(calls, [
    'connect',
    'open-base',
    'script',
    'logout',
    'session-close',
    'transport-close',
  ]);
});

test('flag attaches to the same session and releases only monitor resources', async () => {
  const { services, calls } = fixture(({ calls, wrapped }) => ({
    wrapTransport: () => {
      calls.push('wrap');
      return wrapped;
    },
    connected: () => calls.push('monitor-connected'),
    setPosition: () => calls.push('position'),
    setStep: () => calls.push('step'),
    record: () => calls.push('event'),
    event: () => calls.push('event'),
    setSession: () => calls.push('status'),
    stop: async () => calls.push('monitor-stop'),
  }));
  await runFormalClient({ monitorEnabled: true, env: {}, services });
  assert.equal(calls.filter((call) => call === 'connect').length, 1);
  assert.equal(calls.filter((call) => call === 'open-wrapped').length, 1);
  assert.ok(calls.includes('script'));
  assert.ok(calls.includes('position'));
  assert.equal(calls.at(-1), 'monitor-stop');
});

test('monitored stop never logs out over an in-flight event action', async (t) => {
  let control;
  let controlReady;
  const ready = new Promise((resolve) => {
    controlReady = resolve;
  });
  const { services, calls } = fixture(({ wrapped }) => ({
    wrapTransport: () => wrapped,
    stop: async () => {},
    setEventScriptControl: (fn) => {
      if (fn) {
        control = fn;
        controlReady();
      }
    },
  }));
  const messages = [];
  let sent;
  const actionStarted = new Promise((resolve) => {
    sent = resolve;
  });
  let release;
  const actionSettled = new Promise((resolve) => {
    release = resolve;
  });
  const open = services.openSession;
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.walkingAssetsStale = () => false;
    result.session.player.publicChat = () => ({
      status: 'known',
      messages: [...messages],
      missed: false,
    });
    result.session.player.inventory = () => ({
      backpack: { status: 'known', slots: [] },
      worn: { status: 'known', slots: [] },
    });
    result.session.player.say = async () => {
      sent();
      await actionSettled;
      return { status: 'unknown', reason: 'deadline-or-cancellation', requestSent: true };
    };
    return result;
  };
  services.beforeChat = async () => 'id';
  services.afterChat = async () => false;
  services.runScript = async (_player, signal) => {
    if (!signal.aborted)
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
  };
  let exited = false;
  const running = runFormalClient({
    monitorEnabled: true,
    env: { RUNEHIVE_EXPERIMENT_ACCOUNT: 'test' },
    services,
  }).finally(() => {
    exited = true;
  });
  t.after(async () => {
    release();
    if (!exited) {
      process.emit('SIGINT');
      await running.catch(() => {});
    }
  });
  await ready;
  await control('equip', 'chat/reply-when-named.mjs');
  await new Promise((resolve) => setTimeout(resolve, 300));
  messages.push({ seq: 1, sender: 'friend', text: 'test', local: false });
  await Promise.race([
    actionStarted,
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error('EVENT_DID_NOT_START')), 3000);
      timer.unref();
    }),
  ]);
  process.emit('SIGINT');
  await running;
  assert.equal(calls.includes('logout'), false);
  assert.equal(calls.includes('session-close'), true);
  release();
});

test('monitored stop skips logout when the active script fails to settle', async (t) => {
  const { services, calls } = fixture(({ wrapped }) => ({
    wrapTransport: () => wrapped,
    stop: async () => {},
  }));
  let started;
  const began = new Promise((resolve) => {
    started = resolve;
  });
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  services.scriptStopGraceMs = 20;
  services.runScript = async () => {
    started();
    await pending;
  };
  let exited = false;
  const running = runFormalClient({ monitorEnabled: true, env: {}, services }).finally(() => {
    exited = true;
  });
  t.after(async () => {
    release();
    if (!exited) {
      process.emit('SIGINT');
      await running.catch(() => {});
    }
  });
  await began;
  process.emit('SIGINT');
  await running;
  assert.equal(calls.includes('logout'), false);
  assert.equal(calls.includes('session-close'), true);
  release();
});

test('monitor receives the character name even when it matches the password', async () => {
  for (const [env, expected] of [
    [{ RUNEHIVE_EXPERIMENT_ACCOUNT: 'viewer', RUNEHIVE_EXPERIMENT_PASSWORD: 'separate' }, 'viewer'],
    [{ RUNEHIVE_EXPERIMENT_ACCOUNT: 'viewer' }, 'viewer'],
  ]) {
    const { services } = fixture('fail');
    let label;
    services.startAttachment = async (options) => {
      label = options.characterLabel;
      throw new Error('synthetic monitor unavailable');
    };
    await runFormalClient({ monitorEnabled: true, env, services });
    assert.equal(label, expected);
  }
});

test('monitor startup failure does not prevent the formal bot from running', async () => {
  const { services, calls } = fixture('fail');
  await runFormalClient({ monitorEnabled: true, env: {}, services });
  assert.ok(calls.includes('open-base'));
  assert.ok(calls.includes('script'));
  assert.ok(calls.includes('logout'));
});

test('observer update and cleanup errors do not change the bot outcome', async () => {
  const { services, calls } = fixture(({ calls, wrapped }) => ({
    wrapTransport: () => wrapped,
    connected: () => {
      throw new Error('viewer failed');
    },
    setPosition: () => {
      throw new Error('viewer failed');
    },
    setStep: () => {},
    setScript: () => {},
    setScriptControl: () => {},
    record: () => {},
    event: () => {},
    setSession: () => {},
    stop: async () => {
      calls.push('monitor-stop');
      throw new Error('viewer cleanup failed');
    },
  }));
  await runFormalClient({ monitorEnabled: true, env: {}, services });
  assert.ok(calls.includes('script'));
  assert.ok(calls.includes('logout'));
  assert.ok(calls.includes('monitor-stop'));
});

test('walk flag grants walking and prepares assets only when requested', async () => {
  const source = { marker: 'asset-source' };
  const seen = [];
  for (const script of ['general/idle.mjs', 'navigation/walk.mjs']) {
    const { services, calls } = fixture(() => {
      throw new Error('unexpected monitor');
    });
    const open = services.openSession;
    services.openSession = async (transport, inputs, signal, options) => {
      seen.push(options);
      const result = await open(transport, inputs, signal);
      result.session.prepareWalking = async () => {
        calls.push('prepare-walking');
        return { status: 'ready' };
      };
      result.session.player.position = () => ({
        status: 'known',
        tile: { x: 1, z: 1, level: 0 },
      });
      return result;
    };
    services.assetSource = source;
    await runFormalClient({ script, env: {}, services });
    assert.equal(calls.includes('prepare-walking'), script !== 'general/idle.mjs');
    assert.ok(
      calls.indexOf('prepare-walking') < calls.indexOf('script') || script === 'general/idle.mjs',
    );
  }
  assert.equal(seen[0], undefined);
  assert.equal(seen[1].walking.source, source);
});

test('non-idle scripts grant interaction capability', async () => {
  const seen = [];
  const { services } = fixture(() => {
    throw new Error('unexpected monitor');
  });
  const open = services.openSession;
  services.openSession = async (transport, inputs, signal, options) => {
    seen.push(options);
    const result = await open(transport, inputs, signal);
    result.session.prepareWalking = async () => ({ status: 'ready' });
    result.session.player.position = () => ({ status: 'known', tile: { x: 1, z: 1, level: 0 } });
    return result;
  };
  services.assetSource = {};
  await runFormalClient({ script: 'skilling/tree.mjs', env: {}, services });
  assert.equal(seen[0].interaction, true);
  await runFormalClient({ script: 'general/idle.mjs', env: {}, services });
  assert.equal(seen[1], undefined);
});

test('CLI defaults to idle and accepts --script <name>', () => {
  assert.equal(parseBotArguments([]).script, 'general/idle.mjs');
  assert.equal(parseBotArguments(['--monitor']).script, 'general/idle.mjs');
  assert.equal(
    parseBotArguments(['--script', 'navigation/walk-loop.mjs']).script,
    'navigation/walk-loop.mjs',
  );
  assert.equal(
    parseBotArguments(['--script', 'random-events/strange-box.mjs']).script,
    'random-events/strange-box.mjs',
  );
  assert.equal(parseBotArguments([]).debugEnabled, false);
  assert.equal(parseBotArguments(['--dev']).monitorEnabled, true);
  assert.equal(parseBotArguments(['--dev', '--debug']).debugEnabled, true);
  assert.equal(parseBotArguments(['--dev', '--debug']).devGrants, false);
  assert.equal(parseBotArguments(['--monitor', '--debug']).debugEnabled, true);
  assert.throws(() => parseBotArguments(['--debug']), /INVALID_BOT_ARGUMENTS/);
  assert.throws(() => parseBotArguments(['--dev', '--monitor']), /INVALID_BOT_ARGUMENTS/);
  assert.throws(() => parseBotArguments(['--script', 'nonexistent.mjs']), /INVALID_BOT_ARGUMENTS/);
  assert.throws(() => parseBotArguments(['--script']), /INVALID_BOT_ARGUMENTS/);
});

test('the monitor receives the session writer for viewers and loses it when the run ends', async () => {
  let writer;
  const { services, calls } = fixture(({ calls, wrapped }) => ({
    wrapTransport: () => wrapped,
    connected: () => {},
    setPosition: () => {},
    setStep: () => {},
    setScript: () => {},
    setScriptControl: () => {},
    record: () => {},
    event: () => {},
    setSession: () => {},
    setControl: (given) => {
      writer = given;
      calls.push(given ? 'control-on' : 'control-off');
    },
    stop: async () => {},
  }));
  services.onAction = () => calls.push('action-attempted');
  services.runScript = async () => {
    assert.equal(typeof writer, 'function');
    assert.deepEqual(await writer([{ opcode: 51, payload: new Uint8Array(0) }]), {
      status: 'sent',
    });
    assert.equal(calls.includes('action-attempted'), false, 'viewer input holds no marker');
    process.emit('SIGINT');
  };
  await runFormalClient({ monitorEnabled: true, env: {}, services });
  assert.ok(calls.includes('control-on'));
  assert.ok(calls.includes('human-input:1'));
  assert.equal(calls.filter((call) => call === 'control-off').length, 1);
  assert.equal(writer, null);
});

test('dev give is absent by default and available only with host credentials and flag', async () => {
  for (const enabled of [false, true]) {
    const { services } = fixture('fail');
    const sent = [];
    services.beforeInteraction = async () => 'id';
    services.afterInteraction = async () => false;
    services.sendDevGrant = async (options) => {
      sent.push({ target: options.target, item: options.item, count: options.count });
      return { status: 'submitted' };
    };
    services.runScript = async (player) => {
      if (!enabled) assert.equal(player.devGive, undefined);
      else {
        assert.deepEqual(await player.devGive('bronze_axe', 1), { status: 'submitted' });
        await assert.rejects(player.devGive('axe\ninvalid', 1));
      }
    };
    await runFormalClient({
      devGrants: enabled,
      env: {
        RUNEHIVE_EXPERIMENT_ACCOUNT: 'test',
        RUNEHIVE_DEV_ACCOUNT: 'staff',
        RUNEHIVE_DEV_PASSWORD: 'synthetic',
      },
      services,
    });
    assert.deepEqual(sent, enabled ? [{ target: 'test', item: 'bronze_axe', count: 1 }] : []);
  }
  await assert.rejects(
    runFormalClient({ devGrants: true, env: {} }),
    /DEV_GRANT_CONFIGURATION_REQUIRED/,
  );
  await assert.rejects(
    runFormalClient({
      devGrants: true,
      env: {
        RUNEHIVE_EXPERIMENT_ACCOUNT: 'test',
        RUNEHIVE_DEV_ACCOUNT: 'test',
        RUNEHIVE_DEV_PASSWORD: 'synthetic',
      },
    }),
    /DEV_GRANT_CONFIGURATION_REQUIRED/,
  );
});

test('sealed sample mode uses the wall after its self-check, not the worker script', async () => {
  const { services, calls } = fixture(() => {
    throw new Error('unexpected monitor');
  });
  for (const key of [
    'beforeWalk',
    'afterWalk',
    'beforeChat',
    'afterChat',
    'beforeInteraction',
    'afterInteraction',
  ])
    services[key] = async () => true;
  services.wallSelfCheck = async () => {
    calls.push('wall-check');
    return { ok: true };
  };
  services.runSealedScript = async ({ scriptPath, player, signal }) => {
    calls.push('sealed-script');
    assert.match(scriptPath, /scripts\/general\/idle\.mjs$/);
    assert.equal(player.position().status, 'known');
    assert.ok(signal instanceof AbortSignal);
    return { status: 'finished', reason: 'completed' };
  };
  await runFormalClient({ env: { RUNEHIVE_SEALED_SAMPLES: '1' }, services });
  assert.ok(calls.indexOf('wall-check') < calls.indexOf('connect'));
  assert.ok(calls.includes('sealed-script'));
  assert.equal(calls.includes('script'), false, 'never falls back to an in-worker sample');
  assert.ok(calls.includes('logout'));
});

async function uncertainSealedInteraction(t, validated) {
  const support = wallSupported();
  if (!support.ok) return t.skip(support.reason);
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-formal-deadline-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'sample.mjs');
  const source = `/** Runs. */
export async function run(player, signal) {
    const tree = player.nearbyLocations().locations[0];
    await player.interact(tree, 1, signal, {until:'location-changed'});
  }`;
  await writeFile(file, validated ? await formatScriptSource(source) : source);
  const origin = { x: 3200, z: 3200 };
  const regions = [-1, 0, 1].flatMap((dx) =>
    [-1, 0, 1].map((dz) => ({
      dx,
      dz,
      flags: new Uint8Array(4 * 4096),
      placements:
        dx === 0 && dz === 0 ? [{ id: 1, x: 30, z: 30, level: 0, shape: 10, rotation: 0 }] : [],
    })),
  );
  const journal = {
    status: 'available',
    origin: { x: 3184, z: 3184 },
    centerZone: { x: 3224, z: 3224 },
    level: 0,
    events: [
      ...Array.from({ length: 7 }, (_, x) =>
        Array.from({ length: 7 }, (_, z) => ({
          kind: 'reset',
          zone: { x: 3224 + (x - 3) * 8, z: 3224 + (z - 3) * 8, level: 0 },
        })),
      ).flat(),
      { kind: 'player-update-boundary' },
    ],
  };
  const position = () => ({ status: 'known', tile: { x: 3226, z: 3230, level: 0 } });
  let sends = 0;
  const interaction = new HostInteraction(
    {
      staticAssets: {
        origin,
        regions,
        definitions: new Map([[1, { width: 1, length: 1, blockwalk: true, active: true }]]),
        labels: new Map([[1, { name: 'Tree', options: ['Chop down', null, null, null, null] }]]),
        maximumFootprint: 1,
      },
    },
    {
      position,
      sceneJournal: () => ({ ...journal, events: [...journal.events] }),
      evidence: new GameEvidence(),
      scene: () => ({
        origin,
        level: 0,
        grid: { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) },
        ticket: { isCurrent: () => true },
      }),
      hasUnresolvedMovement: () => false,
      send: async () => {
        sends++;
      },
    },
  );
  const store = createRecoveryStore(path.join(directory, 'recovery'));
  const run = '00000000-0000-4000-8000-000000000001';
  const action = '00000000-0000-4000-8000-000000000002';
  store.reserve('test', run);
  const { services, calls } = fixture(() => {
    throw new Error('unexpected monitor');
  });
  const open = services.openSession;
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.player.position = position;
    result.session.player.nearbyLocations = () => interaction.nearby();
    result.session.player.interact = (...input) => interaction.interact(...input);
    return result;
  };
  services.beforeWalk =
    services.afterWalk =
    services.beforeChat =
    services.afterChat =
      async () => true;
  services.beforeInteraction = async (category) => {
    store.beginInteraction('test', run, action, category);
    return action;
  };
  let settled;
  const outcomeObserved = new Promise((resolve) => {
    settled = resolve;
  });
  services.afterInteraction = async (id, outcome) => {
    const result = store.finishInteraction('test', run, id, outcome);
    settled(outcome);
    return result;
  };
  services.runSealedScript = ({ player, signal }) =>
    (validated ? runValidatedSealedScript : runSealedScript)({
      scriptPath: file,
      player,
      signal,
      limits: { deadlineMs: 300 },
    });
  let exited = false;
  const running = runFormalClient({
    script: 'skilling/makeArrowshafts.mjs',
    env: { RUNEHIVE_SEALED_SAMPLES: '1' },
    services,
  }).finally(() => {
    exited = true;
  });
  t.after(async () => {
    if (!exited) {
      process.emit('SIGINT');
      await running.catch(() => {});
    }
  });
  let timeout;
  const outcome = await Promise.race([
    outcomeObserved,
    new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('INTERACTION_NOT_SETTLED')), 15000);
    }),
  ]).finally(() => clearTimeout(timeout));
  assert.deepEqual(
    [outcome.status, outcome.reason, outcome.requestSent],
    ['unknown', 'deadline-or-cancellation', true],
  );
  assert.equal(interaction.unresolved, true);
  assert.equal(sends, 1);
  assert.deepEqual(store.read('test').pending, [
    { id: action, kind: 'interact', category: 'location' },
  ]);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(exited, false, 'an uncertain action does not trigger automatic disconnect');
  assert.equal(calls.includes('logout'), false);
  process.emit('SIGINT');
  await running;
  assert.equal(
    calls.includes('logout'),
    false,
    'explicit shutdown does not send logout over an uncertain action',
  );
  assert.equal(calls.includes('session-close'), true);
}

test('sealed deadline keeps a real uncertain interaction connected and journaled until stop', (t) =>
  uncertainSealedInteraction(t, false));

test('validated wall deadline keeps a formal-host uncertain interaction journaled until stop', (t) =>
  uncertainSealedInteraction(t, true));

test('recovery sessions reconstruct fresh observations without installing action controls or running scripts', async () => {
  const controls = [];
  const steps = [];
  const { services, calls } = fixture(({ wrapped }) => ({
    wrapTransport: () => wrapped,
    connected: () => {},
    setPosition: () => {},
    setStep: (value) => steps.push(value),
    record: () => {},
    event: () => {},
    setSession: () => {},
    setControl: (value) => controls.push(value),
    setScriptControl: (value) => controls.push(value),
    setEventScriptControl: (value) => controls.push(value),
    stop: async () => {},
  }));
  services.recoveryWindowMs = 20;
  await runFormalClient({ recovery: true, monitorEnabled: true, env: {}, services });
  assert.ok(calls.includes('open-wrapped'));
  assert.ok(calls.includes('logout'));
  assert.equal(calls.includes('script'), false);
  assert.equal(
    controls.some((control) => typeof control === 'function'),
    false,
  );
  assert.ok(steps.some((step) => step.includes('Read-only recovery')));
});

test('script gameplay attempts are reported before the host sends them', async () => {
  const { services, calls } = fixture(() => {
    throw new Error('unexpected monitor');
  });
  const open = services.openSession;
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.player.say = async () => {
      calls.push('sent');
      return { status: 'sent' };
    };
    return result;
  };
  services.onAction = () => calls.push('action-attempted');
  services.runScript = async (player) => {
    await player.say('hello');
  };
  await runFormalClient({ env: {}, services });
  assert.ok(calls.indexOf('action-attempted') < calls.indexOf('sent'));
});

test('walk dispatch waits for durable intent and records settled evidence before returning', async () => {
  const { services, calls } = fixture(() => {
    throw new Error('unexpected monitor');
  });
  const open = services.openSession;
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.player.walkTo = async () => {
      calls.push('walk-sent');
      return { status: 'completed', reason: 'arrival-observed', requestSent: true };
    };
    return result;
  };
  services.beforeWalk = async () => {
    calls.push('intent-durable');
    return 'id';
  };
  services.afterWalk = async (id, result) => {
    assert.equal(id, 'id');
    assert.equal(result.status, 'completed');
    calls.push('outcome-durable');
  };
  services.runScript = async (player) => {
    await player.walkTo({ x: 1, z: 1, level: 0 }, new AbortController().signal);
    calls.push('script-observed');
  };
  await runFormalClient({ env: {}, services });
  assert.ok(calls.indexOf('intent-durable') < calls.indexOf('walk-sent'));
  assert.ok(calls.indexOf('walk-sent') < calls.indexOf('outcome-durable'));
  assert.ok(calls.indexOf('outcome-durable') < calls.indexOf('script-observed'));
});

test('an uncertain tracked walk blocks automatic follow-on actions', async () => {
  const { services, calls } = fixture(() => {
    throw new Error('unexpected monitor');
  });
  const open = services.openSession;
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.player.walkTo = async () => ({
      status: 'unknown',
      reason: 'deadline-or-cancellation',
      requestSent: true,
    });
    result.session.player.say = async () => {
      calls.push('unsafe-follow-on');
    };
    return result;
  };
  services.beforeWalk = async () => 'id';
  services.afterWalk = async () => {};
  services.runScript = async (player) => {
    await player.walkTo({ x: 1, z: 1, level: 0 }, new AbortController().signal);
    await assert.rejects(player.say('hello'), { message: 'ACTION_RECOVERY_REQUIRED' });
  };
  await runFormalClient({ env: {}, services });
  assert.equal(calls.includes('unsafe-follow-on'), false);
});

test('failed durable admission never dispatches a walk or another automatic action', async () => {
  const { services, calls } = fixture(() => {
    throw new Error('unexpected monitor');
  });
  const open = services.openSession;
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.player.walkTo = async () => {
      calls.push('walk-sent');
    };
    result.session.player.say = async () => {
      calls.push('unsafe-follow-on');
    };
    return result;
  };
  services.beforeWalk = async () => {
    throw new Error('RECOVERY_UNAVAILABLE');
  };
  services.afterWalk = async () => {
    throw new Error('unexpected');
  };
  services.runScript = async (player) => {
    await assert.rejects(player.walkTo({ x: 1, z: 1, level: 0 }, new AbortController().signal), {
      message: 'RECOVERY_UNAVAILABLE',
    });
    await assert.rejects(player.say('hello'), { message: 'ACTION_RECOVERY_REQUIRED' });
  };
  await runFormalClient({ env: {}, services });
  assert.equal(calls.includes('walk-sent'), false);
  assert.equal(calls.includes('unsafe-follow-on'), false);
});

test('public chat waits for durable intent and records only sent status', async () => {
  const { services, calls } = fixture(() => {
    throw new Error('unexpected monitor');
  });
  const open = services.openSession;
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.player.say = async () => {
      calls.push('chat-write');
      return { status: 'sent', reason: 'written', requestSent: true };
    };
    return result;
  };
  services.beforeChat = async (...args) => {
    assert.equal(args.length, 0, 'chat text does not enter the durable intent');
    calls.push('chat-intent');
    return 'chat-id';
  };
  services.afterChat = async (id, outcome) => {
    assert.equal(id, 'chat-id');
    assert.equal(outcome.status, 'sent');
    calls.push('chat-evidence');
    return true;
  };
  services.runScript = async (player) => {
    const result = await player.say('private message');
    assert.equal(result.status, 'sent');
    calls.push('script-observed');
  };
  await runFormalClient({ env: {}, services });
  assert.ok(calls.indexOf('chat-intent') < calls.indexOf('chat-write'));
  assert.ok(calls.indexOf('chat-write') < calls.indexOf('chat-evidence'));
  assert.ok(calls.indexOf('chat-evidence') < calls.indexOf('script-observed'));
});

test('unknown chat write or unclassified result blocks automatic follow-on', async () => {
  for (const outcome of [
    { status: 'unknown', reason: 'write-failed', requestSent: true },
    { status: 'sent', reason: 'unexpected', requestSent: true },
  ]) {
    const { services, calls } = fixture(() => {
      throw new Error('unexpected monitor');
    });
    const open = services.openSession;
    services.openSession = async (...args) => {
      const result = await open(...args);
      result.session.player.say = async () => outcome;
      result.session.player.interact = async () => {
        calls.push('unsafe-follow-on');
      };
      return result;
    };
    services.beforeChat = async () => 'id';
    services.afterChat = async () => false;
    services.runScript = async (player) => {
      await player.say('hello');
      await assert.rejects(player.interact({}), { message: 'ACTION_RECOVERY_REQUIRED' });
    };
    await runFormalClient({ env: {}, services });
    assert.equal(calls.includes('unsafe-follow-on'), false);
  }
});

test('a gated run reports the interruption with the character state', async () => {
  const events = [];
  const { services } = fixture(({ wrapped }) => ({
    wrapTransport: () => wrapped,
    stop: async () => {},
    event: (event) => events.push(event),
  }));
  const open = services.openSession;
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.player.say = async () => ({
      status: 'unknown',
      reason: 'write-failed',
      requestSent: true,
    });
    result.session.player.inventory = () => ({
      backpack: { status: 'known', slots: [{ slot: 0, item: 1, name: 'Knife', count: 1 }] },
      worn: { status: 'known', slots: [] },
    });
    return result;
  };
  services.beforeChat = async () => 'id';
  services.afterChat = async () => false;
  services.runScript = async (player) => {
    await player.say('hello');
    await assert.rejects(player.say('again'), { message: 'ACTION_RECOVERY_REQUIRED' });
    process.emit('SIGINT');
  };
  await runFormalClient({ monitorEnabled: true, env: {}, services });
  const reports = events.filter((event) => event.name === 'interruption');
  assert.equal(reports.length, 1, 'the run is reported once, when it becomes gated');
  assert.deepEqual(
    {
      kind: reports[0].details.kind,
      method: reports[0].details.method,
      reason: reports[0].details.reason,
      gate: reports[0].details.gate,
      position: reports[0].details.position,
      backpack: reports[0].details.backpack,
    },
    {
      kind: 'action-uncertain',
      method: 'say',
      reason: 'write-failed',
      gate: 'blocked',
      position: '1,2,0',
      backpack: '1 unnamed',
    },
  );
});

test('talkTo reports a gameplay attempt before its NPC request', async () => {
  const { services, calls } = fixture(() => {
    throw new Error('unexpected monitor');
  });
  const open = services.openSession;
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.player.interactNpc = async () => {
      calls.push('npc-request');
      return { status: 'unknown', reason: 'no-response-observed', requestSent: true };
    };
    return result;
  };
  services.onAction = () => calls.push('action-attempted');
  services.runScript = async (player) => {
    await player.talkTo(
      { index: 1, type: 1, options: [{ label: 'Talk-to', number: 1 }] },
      new AbortController().signal,
    );
  };
  await runFormalClient({ env: {}, services });
  assert.ok(calls.indexOf('action-attempted') >= 0);
  assert.ok(calls.indexOf('action-attempted') < calls.indexOf('npc-request'));
});

test('a script cannot use a dev grant as automatic follow-on after an uncertain walk', async () => {
  const { services, calls } = fixture('fail');
  const open = services.openSession;
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.player.walkTo = async () => ({
      status: 'unknown',
      reason: 'deadline-or-cancellation',
      requestSent: true,
    });
    return result;
  };
  services.beforeWalk = async () => 'id';
  services.afterWalk = async () => false;
  services.sendDevGrant = async () => {
    calls.push('grant-sent');
    return { status: 'submitted' };
  };
  services.runScript = async (player) => {
    await player.walkTo({ x: 1, z: 1, level: 0 }, new AbortController().signal);
    await assert.rejects(player.devGive('bronze_axe', 1), { message: 'DEV_GRANT_UNAVAILABLE' });
  };
  await runFormalClient({
    devGrants: true,
    env: {
      RUNEHIVE_EXPERIMENT_ACCOUNT: 'test',
      RUNEHIVE_DEV_ACCOUNT: 'staff',
      RUNEHIVE_DEV_PASSWORD: 'synthetic',
    },
    services,
  });
  assert.equal(calls.includes('grant-sent'), false);
});

test('uncertain NPC and dialogue interactions block automatic follow-on', async () => {
  for (const method of [
    'interactNpc',
    'continueDialogue',
    'chooseDialogue',
    'interactInventory',
    'interact',
  ]) {
    const { services, calls } = fixture('fail');
    const open = services.openSession;
    services.openSession = async (...args) => {
      const result = await open(...args);
      result.session.player[method] = async () => ({
        status: 'unknown',
        reason: 'no-response-observed',
        requestSent: true,
      });
      result.session.player.say = async () => {
        calls.push('unsafe-follow-on');
      };
      return result;
    };
    services.runScript = async (player) => {
      await player[method]({});
      await assert.rejects(player.say('hello'), { message: 'ACTION_RECOVERY_REQUIRED' });
    };
    await runFormalClient({ env: {}, services });
    assert.equal(calls.includes('unsafe-follow-on'), false, method);
  }
});

test('an interaction refused before sending does not itself block follow-on', async () => {
  const { services, calls } = fixture('fail');
  const open = services.openSession;
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.player.interactNpc = async () => ({
      status: 'unknown',
      reason: 'npc-unavailable',
      requestSent: false,
    });
    result.session.player.say = async () => {
      calls.push('follow-on');
      return { status: 'sent' };
    };
    return result;
  };
  services.runScript = async (player) => {
    await player.interactNpc({});
    await player.say('hello');
  };
  await runFormalClient({ env: {}, services });
  assert.equal(calls.includes('follow-on'), true);
});

test('an uncertain dev grant blocks a script from issuing further actions', async () => {
  const { services, calls } = fixture('fail');
  services.beforeInteraction = async () => 'id';
  services.afterInteraction = async () => false;
  const open = services.openSession;
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.player.say = async () => {
      calls.push('unsafe-follow-on');
    };
    return result;
  };
  services.sendDevGrant = async () => ({ status: 'unknown', stage: 'command' });
  services.runScript = async (player) => {
    assert.equal((await player.devGive('bronze_axe', 1)).status, 'unknown');
    await assert.rejects(player.say('hello'), { message: 'ACTION_RECOVERY_REQUIRED' });
  };
  await runFormalClient({
    devGrants: true,
    env: {
      RUNEHIVE_EXPERIMENT_ACCOUNT: 'test',
      RUNEHIVE_DEV_ACCOUNT: 'staff',
      RUNEHIVE_DEV_PASSWORD: 'synthetic',
    },
    services,
  });
  assert.equal(calls.includes('unsafe-follow-on'), false);
});

test('cancelling an in-flight dev grant reaches transport and gates subsequent actions', async () => {
  const { services, calls } = fixture('fail');
  services.beforeInteraction = async () => 'id';
  services.afterInteraction = async () => false;
  const open = services.openSession;
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.player.say = async () => calls.push('unsafe-follow-on');
    return result;
  };
  let started;
  const grantStarted = new Promise((resolve) => (started = resolve));
  services.sendDevGrant = async ({ signal }) => {
    started();
    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    return { status: 'unknown', stage: 'command' };
  };
  services.runScript = async (player) => {
    const controller = new AbortController();
    const pending = player.devGive('bronze_axe', 1, controller.signal);
    await grantStarted;
    controller.abort();
    assert.deepEqual(await pending, { status: 'unknown', stage: 'command' });
    await assert.rejects(player.say('hello'), { message: 'ACTION_RECOVERY_REQUIRED' });
  };
  await runFormalClient({
    devGrants: true,
    env: {
      RUNEHIVE_EXPERIMENT_ACCOUNT: 'test',
      RUNEHIVE_DEV_ACCOUNT: 'staff',
      RUNEHIVE_DEV_PASSWORD: 'synthetic',
    },
    services,
  });
  assert.equal(calls.includes('unsafe-follow-on'), false);
});

test('interactions are recorded durably before dispatch and unresolved ones block follow-on', async () => {
  const { services, calls } = fixture('fail');
  const open = services.openSession;
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.player.continueDialogue = async () => {
      calls.push('dispatch');
      return { status: 'unknown', reason: 'request-outcome-unknown', requestSent: true };
    };
    return result;
  };
  services.beforeInteraction = async (category) => {
    calls.push(`before:${category}`);
    return 'id';
  };
  services.afterInteraction = async () => {
    calls.push('after');
    return false;
  };
  services.runScript = async (player) => {
    await player.continueDialogue();
    await assert.rejects(player.continueDialogue(), { message: 'ACTION_RECOVERY_REQUIRED' });
  };
  await runFormalClient({ env: {}, services });
  const tracked = calls.filter((c) => ['before:dialogue', 'dispatch', 'after'].includes(c));
  assert.deepEqual(tracked, ['before:dialogue', 'dispatch', 'after']);
});

test('a dev grant does not mark the run as having acted, but viewer input does', async () => {
  const { services, calls } = fixture('fail');
  services.beforeInteraction = async () => 'id';
  services.afterInteraction = async () => false;
  services.onAction = () => calls.push('action-attempted');
  services.sendDevGrant = async () => ({ status: 'submitted' });
  services.runScript = async (player) => {
    await player.devGive('bronze_axe', 1);
  };
  await runFormalClient({
    devGrants: true,
    env: {
      RUNEHIVE_EXPERIMENT_ACCOUNT: 'test',
      RUNEHIVE_DEV_ACCOUNT: 'staff',
      RUNEHIVE_DEV_PASSWORD: 'synthetic',
    },
    services,
  });
  assert.equal(calls.includes('action-attempted'), false);
});

test('trusted navigation submits each step through durable action admission', async () => {
  const { services, calls } = fixture(() => {
    throw new Error('unexpected monitor');
  });
  const open = services.openSession;
  let here = { x: 1, z: 2, level: 0 };
  const destination = { x: 2, z: 2, level: 0 };
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.player.position = () => ({ status: 'known', tile: here });
    result.session.player.nearbyLocations = () => ({ status: 'known', locations: [] });
    result.session.player.interact = async () => {
      throw Error('unexpected');
    };
    result.session.player.walkTo = async (target) => {
      calls.push('walk-sent');
      here = target;
      return { status: 'completed', reason: 'arrival-observed', requestSent: true };
    };
    result.session.planLocalJourney = (target) =>
      here.x === target.x
        ? { kind: 'arrived', position: here }
        : { kind: 'walk', position: here, target };
    return result;
  };
  services.beforeWalk = async () => {
    calls.push('intent-durable');
    return 'id';
  };
  services.afterWalk = async () => {
    calls.push('outcome-durable');
    return true;
  };
  services.runScript = async (player, signal) => {
    const result = await player.navigateTo(destination, signal);
    assert.equal(result.status, 'completed');
    assert.equal(player.navigationProgress().result.status, 'completed');
    calls.push('script-observed');
  };
  await runFormalClient({ env: {}, services });
  assert.ok(calls.indexOf('intent-durable') < calls.indexOf('walk-sent'));
  assert.ok(calls.indexOf('walk-sent') < calls.indexOf('outcome-durable'));
  assert.ok(calls.indexOf('outcome-durable') < calls.indexOf('script-observed'));
});

test('submitted debug grant retains a durable marker and blocks subsequent actions', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'grant-recovery-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'recovery');
  const store = createRecoveryStore(root);
  const run = '00000000-0000-4000-8000-000000000001';
  const id = '00000000-0000-4000-8000-000000000002';
  store.reserve('test', run);
  const { services, calls } = fixture('fail');
  services.beforeInteraction = async (category) => {
    store.beginInteraction('test', run, id, category);
    calls.push('journaled');
    return id;
  };
  services.afterInteraction = async () => {
    throw new Error('unexpected settlement');
  };
  services.sendDevGrant = async () => {
    calls.push('grant-sent');
    return { status: 'submitted' };
  };
  let blocked = false;
  services.runScript = async (player) => {
    await player.devGive('bronze_axe', 1);
    try {
      await player.devGive('bronze_sword', 1);
    } catch {
      blocked = true;
    }
  };
  await runFormalClient({
    devGrants: true,
    env: {
      RUNEHIVE_EXPERIMENT_ACCOUNT: 'test',
      RUNEHIVE_DEV_ACCOUNT: 'staff',
      RUNEHIVE_DEV_PASSWORD: 'synthetic',
    },
    services,
  });
  assert.deepEqual(
    calls.filter((entry) => ['journaled', 'grant-sent'].includes(entry)),
    ['journaled', 'grant-sent'],
  );
  assert.equal(blocked, true);
  assert.equal(calls.includes('logout'), false);
  const restarted = createRecoveryStore(root);
  assert.equal(restarted.read('test').pending[0].category, 'debug-grant');
  assert.throws(() => restarted.reserve('test', '00000000-0000-4000-8000-000000000003'));
});

test('cancellation while grant admission is pending never sends and retains recovery gate', async () => {
  const { services, calls } = fixture('fail');
  let admit;
  let started;
  const admissionStarted = new Promise((resolve) => (started = resolve));
  services.beforeInteraction = async () => {
    started();
    await new Promise((resolve) => (admit = resolve));
    return 'id';
  };
  services.afterInteraction = async () => {
    calls.push('settled');
  };
  services.sendDevGrant = async () => {
    calls.push('grant-sent');
    return { status: 'submitted' };
  };
  let outcome;
  services.runScript = async (player) => {
    const controller = new AbortController();
    const pending = player.devGive('bronze_axe', 1, controller.signal);
    await admissionStarted;
    controller.abort();
    admit();
    outcome = await pending;
  };
  await runFormalClient({
    devGrants: true,
    env: {
      RUNEHIVE_EXPERIMENT_ACCOUNT: 'test',
      RUNEHIVE_DEV_ACCOUNT: 'staff',
      RUNEHIVE_DEV_PASSWORD: 'synthetic',
    },
    services,
  });
  assert.deepEqual(outcome, { status: 'unknown', stage: 'before-command' });
  assert.equal(calls.includes('grant-sent'), false);
  assert.equal(calls.includes('settled'), false);
  assert.equal(calls.includes('logout'), false);
});

test('fresh expected inventory evidence settles a debug grant before releasing the gate', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'grant-observed-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createRecoveryStore(directory);
  const run = '00000000-0000-4000-8000-000000000001';
  const id = '00000000-0000-4000-8000-000000000002';
  store.reserve('test', run);
  const { services } = fixture('fail');
  const open = services.openSession;
  let snapshot = {
    status: 'known',
    revision: 1,
    changes: 0,
    slots: [{ slot: 0, item: 12, count: 5 }],
  };
  services.openSession = async (...args) => {
    const result = await open(...args);
    result.session.backpackSnapshot = () => structuredClone(snapshot);
    return result;
  };
  services.beforeInteraction = async (category) => {
    store.beginInteraction('test', run, id, category);
    return id;
  };
  services.afterInteraction = async (action, outcome) =>
    store.finishInteraction('test', run, action, outcome);
  services.sendDevGrant = async () => {
    setTimeout(() => {
      snapshot = {
        status: 'known',
        revision: 2,
        changes: 1,
        slots: [{ slot: 0, item: 12, count: 7 }],
      };
    }, 10);
    return { status: 'submitted', expectedItem: 12 };
  };
  let outcome;
  services.runScript = async (player) => {
    outcome = await player.devGive('test_item', 2);
  };
  await runFormalClient({
    devGrants: true,
    env: { RUNEHIVE_EXPERIMENT_ACCOUNT: 'test' },
    services,
  });
  assert.deepEqual(outcome, { status: 'observed', item: 12 });
  assert.equal(store.read('test').pending.length, 0);
  assert.equal(store.read('test').recent[0].result.reason, 'debug-grant-inventory-observed');
});

test('early packet, unrelated change, cancellation, or failed durable settlement keeps a grant gated', async () => {
  for (const mode of ['early', 'unrelated', 'cancelled', 'not-durable']) {
    const { services } = fixture('fail');
    const open = services.openSession;
    let snapshot = {
      status: 'known',
      revision: 1,
      changes: 0,
      slots: [{ slot: 0, item: 20, count: 1 }],
    };
    const expected = {
      status: 'known',
      revision: 2,
      changes: 1,
      slots: [
        { slot: 0, item: 20, count: 1 },
        { slot: 1, item: 12, count: 1 },
      ],
    };
    services.openSession = async (...args) => {
      const result = await open(...args);
      result.session.backpackSnapshot = () => structuredClone(snapshot);
      return result;
    };
    let settlements = 0;
    services.beforeInteraction = async () => 'id';
    services.afterInteraction = async () => {
      settlements++;
      return false;
    };
    const controller = new AbortController();
    services.sendDevGrant = async () => {
      if (mode === 'early') snapshot = expected;
      else
        setTimeout(() => {
          if (mode === 'cancelled') controller.abort();
          snapshot =
            mode === 'unrelated'
              ? { ...expected, slots: [{ slot: 0, item: 20, count: 2 }, expected.slots[1]] }
              : expected;
        }, 10);
      return { status: 'submitted', expectedItem: 12 };
    };
    let outcome;
    let blocked = false;
    services.runScript = async (player) => {
      outcome = await player.devGive('test_item', 1, controller.signal);
      try {
        await player.devGive('test_item', 1);
      } catch {
        blocked = true;
      }
    };
    await runFormalClient({
      devGrants: true,
      env: { RUNEHIVE_EXPERIMENT_ACCOUNT: 'test' },
      services,
    });
    assert.equal(outcome.status, 'submitted', mode);
    assert.equal(blocked, true, mode);
    assert.equal(settlements, mode === 'not-durable' ? 1 : 0, mode);
  }
});

test('cancellation during grant settlement reports the durable outcome across restart', async (t) => {
  for (const durable of [true, false]) {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'grant-settlement-race-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const store = createRecoveryStore(directory);
    const run = '00000000-0000-4000-8000-000000000001';
    const id = '00000000-0000-4000-8000-000000000002';
    store.reserve('test', run);
    const { services } = fixture('fail');
    const open = services.openSession;
    let snapshot = { status: 'known', revision: 1, changes: 0, slots: [] };
    services.openSession = async (...args) => {
      const result = await open(...args);
      result.session.backpackSnapshot = () => structuredClone(snapshot);
      result.session.player.say = async () => ({ status: 'completed' });
      return result;
    };
    services.beforeInteraction = async (category) => {
      store.beginInteraction('test', run, id, category);
      return id;
    };
    let settlementStarted;
    const started = new Promise((resolve) => (settlementStarted = resolve));
    let release;
    const waiting = new Promise((resolve) => (release = resolve));
    services.afterInteraction = async (action, outcome) => {
      settlementStarted();
      await waiting;
      return durable ? store.finishInteraction('test', run, action, outcome) : false;
    };
    services.sendDevGrant = async () => {
      setTimeout(() => {
        snapshot = {
          status: 'known',
          revision: 2,
          changes: 1,
          slots: [{ slot: 0, item: 12, count: 1 }],
        };
      }, 10);
      return { status: 'submitted', expectedItem: 12 };
    };
    const controller = new AbortController();
    let outcome;
    let blocked;
    services.runScript = async (player) => {
      const pending = player.devGive('test_item', 1, controller.signal);
      await started;
      controller.abort();
      assert.equal(createRecoveryStore(directory).read('test').pending.length, 1);
      release();
      outcome = await pending;
      try {
        await player.say('hello');
        blocked = false;
      } catch {
        blocked = true;
      }
    };
    await runFormalClient({
      devGrants: true,
      env: { RUNEHIVE_EXPERIMENT_ACCOUNT: 'test' },
      services,
    });
    assert.deepEqual(outcome, durable ? { status: 'observed', item: 12 } : { status: 'submitted' });
    assert.equal(blocked, !durable);
    const restarted = createRecoveryStore(directory).read('test');
    assert.equal(
      restarted.pending.some((entry) => entry.id === id),
      !durable,
    );
    if (durable) assert.equal(restarted.recent[0].result.reason, 'debug-grant-inventory-observed');
  }
});
