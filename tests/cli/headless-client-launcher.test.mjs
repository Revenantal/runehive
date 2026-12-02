import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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

test('bot CLI rejects unknown flags without starting a session', () => {
  const result = spawnSync(process.execPath, ['tools/headless-client/cli.mjs', '--bad'], {
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /npm run bot/);
});

test('walk flag grants walking and prepares assets only when requested', async () => {
  const source = { marker: 'asset-source' };
  const seen = [];
  for (const script of ['idle.mjs', 'walk.mjs']) {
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
    assert.equal(calls.includes('prepare-walking'), script !== 'idle.mjs');
    assert.ok(calls.indexOf('prepare-walking') < calls.indexOf('script') || script === 'idle.mjs');
  }
  assert.equal(seen[0], undefined);
  assert.equal(seen[1].walking.source, source);
});

test('bot CLI accepts the script flag and rejects unknown script names', () => {
  const unknown = spawnSync(
    process.execPath,
    ['tools/headless-client/cli.mjs', '--script', 'nonexistent.mjs'],
    { encoding: 'utf8', timeout: 5000 },
  );
  assert.equal(unknown.status, 2);
  const repeated = spawnSync(
    process.execPath,
    ['tools/headless-client/cli.mjs', '--script', 'idle.mjs', '--script', 'idle.mjs'],
    { encoding: 'utf8', timeout: 5000 },
  );
  assert.equal(repeated.status, 2);
  const help = spawnSync(process.execPath, ['tools/headless-client/cli.mjs', '--help'], {
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.match(help.stdout, /--script/);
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
  await runFormalClient({ script: 'tree.mjs', env: {}, services });
  assert.equal(seen[0].interaction, true);
  await runFormalClient({ script: 'idle.mjs', env: {}, services });
  assert.equal(seen[1], undefined);
});

test('CLI defaults to idle and accepts --script <name>', () => {
  assert.equal(parseBotArguments([]).script, 'idle.mjs');
  assert.equal(parseBotArguments(['--monitor']).script, 'idle.mjs');
  assert.equal(parseBotArguments(['--script', 'walk-loop.mjs']).script, 'walk-loop.mjs');
  assert.equal(parseBotArguments(['--script', 'solve-box.mjs']).script, 'solve-box.mjs');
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
  services.runScript = async () => {
    assert.equal(typeof writer, 'function');
    assert.deepEqual(await writer([{ opcode: 51, payload: new Uint8Array(0) }]), {
      status: 'sent',
    });
    process.emit('SIGINT');
  };
  await runFormalClient({ monitorEnabled: true, env: {}, services });
  assert.ok(calls.includes('control-on'));
  assert.ok(calls.includes('human-input:1'));
  assert.equal(calls.filter((call) => call === 'control-off').length, 1);
  assert.equal(writer, null);
});

test('runehive bot validates arguments and prints help without starting a session', () => {
  const run = (...args) =>
    spawnSync(process.execPath, ['tools/runehive.mjs', 'bot', ...args], {
      encoding: 'utf8',
      timeout: 5000,
    });
  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /runehive bot \[--monitor\]/);
  assert.match(help.stdout, /view and control the character/);
  assert.match(help.stdout, /--script/);
  const bad = run('--bad');
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /runehive bot/);
  assert.equal(run('--script', 'nonexistent.mjs').status, 2);
});

test('dev give is absent by default and available only with host credentials and flag', async () => {
  for (const enabled of [false, true]) {
    const { services } = fixture('fail');
    const sent = [];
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
