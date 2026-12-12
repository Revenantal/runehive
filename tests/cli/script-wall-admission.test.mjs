import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { admitScript } from '../../tools/script-wall/admission.mjs';

function fakeChild(code, capture) {
  return () => {
    const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'ignore'] });
    capture(child);
    return child;
  };
}

test('admission fails closed when prlimit cannot launch', async () => {
  let attempts = 0;
  await assert.rejects(
    admitScript('unused', undefined, {
      launch: (command, args, options) => {
        attempts++;
        assert.equal(command, '/usr/bin/prlimit');
        return spawn('/nonexistent/runehive-prlimit', args, options);
      },
    }),
    /SCRIPT_ADMISSION_FAILED/,
  );
  assert.equal(attempts, 1);
  await assert.rejects(
    admitScript('unused', undefined, {
      launch: () => {
        throw new Error('launch failed');
      },
    }),
    /SCRIPT_ADMISSION_FAILED/,
  );
});

let prlimitAvailable = process.platform === 'linux';
try {
  accessSync('/usr/bin/prlimit', constants.X_OK);
} catch {
  prlimitAvailable = false;
}

test(
  'admission launches under an actual hard and soft address-space limit',
  { skip: !prlimitAvailable },
  async () => {
    const source = await admitScript('unused', undefined, {
      launch: (command, args, options) => {
        assert.equal(command, '/usr/bin/prlimit');
        assert.deepEqual(args.slice(0, 3), ['--as=3221225472', '--', process.execPath]);
        assert.deepEqual(options.env, {});
        const probe = `const limits = require('node:fs').readFileSync('/proc/self/limits', 'utf8');
        process.stdout.write(JSON.stringify({ok: true, source: Buffer.from(limits).toString('base64')}));`;
        return spawn(command, [...args.slice(0, 3), '-e', probe], options);
      },
    });
    const addressSpace = source
      .toString()
      .split('\n')
      .find((line) => line.startsWith('Max address space'));
    assert.match(addressSpace, /^Max address space\s+3221225472\s+3221225472\s+bytes/);
  },
);

test('hung admission is killed and reaped at the deadline', async () => {
  let child;
  await assert.rejects(
    admitScript('unused', undefined, {
      launch: fakeChild('setInterval(() => {}, 1000)', (value) => {
        child = value;
      }),
      deadlineMs: 100,
    }),
    /SCRIPT_ADMISSION_TIMEOUT/,
  );
  assert.equal(child.signalCode, 'SIGKILL');
});

test('aborting during admission kills and reaps the child', async () => {
  const controller = new AbortController();
  let child;
  const pending = admitScript('unused', controller.signal, {
    launch: fakeChild('setInterval(() => {}, 1000)', (value) => {
      child = value;
    }),
  });
  controller.abort();
  await assert.rejects(pending, /SCRIPT_ADMISSION_CANCELLED/);
  assert.equal(child.signalCode, 'SIGKILL');
});

test('pre-aborted admission never launches a child', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    admitScript('unused', controller.signal, {
      launch: () => {
        throw new Error('launched');
      },
    }),
    /SCRIPT_ADMISSION_CANCELLED/,
  );
});

test('admission rejects malformed, oversized and noncanonical child output', async () => {
  for (const output of [
    'not json',
    JSON.stringify({ ok: true, source: 'YQ', extra: true }),
    JSON.stringify({ ok: true, source: '/w==' }),
    JSON.stringify({ ok: true, source: Buffer.alloc(65537).toString('base64') }),
    'x'.repeat(100000),
  ]) {
    await assert.rejects(
      admitScript('unused', undefined, {
        launch: fakeChild(`process.stdout.write(${JSON.stringify(output)})`, () => {}),
      }),
      /SCRIPT_ADMISSION_FAILED/,
    );
  }
});
