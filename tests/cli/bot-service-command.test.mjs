import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { runBotServiceCommand } from '../../tools/bot-service/command.mjs';

function stream() {
  let text = '';
  return {
    isTTY: false,
    write(value) {
      text += value;
    },
    value() {
      return text;
    },
  };
}

test('rejects invalid service flags without starting anything', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rh-cmd-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const flags of [
    ['--debug'],
    ['--monitor', '--dev'],
    ['--monitor', '--monitor'],
    ['--unknown'],
    ['--dev-grants'],
  ]) {
    const errors = stream();
    const options = { root, output: stream(), errors, input: { isTTY: false } };
    assert.equal(await runBotServiceCommand(['start', ...flags], options), 2);
    assert.match(errors.value(), /Usage/);
  }
});

test('starts and stops the background service without starting a game client', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rh-cmd-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const output = stream();
  const errors = stream();
  const opts = { root, output, errors, input: { isTTY: false } };
  assert.equal(await runBotServiceCommand(['start'], opts), 0);
  t.after(() => runBotServiceCommand(['stop'], opts));
  assert.equal(await runBotServiceCommand(['status'], opts), 0);
  assert.equal(await runBotServiceCommand(['bot', 'list'], opts), 0);
  assert.equal(await runBotServiceCommand(['bot', 'start', 'Test'], opts), 1);
  assert.match(errors.value(), /PASSWORD_TERMINAL_REQUIRED/);
  assert.equal(await runBotServiceCommand(['stop'], opts), 0);
});

test('restart needs a stored account and never restarts on unconfirmed logout', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rh-cmd-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const errors = stream();
  const opts = { root, output: stream(), errors, input: { isTTY: false } };
  assert.equal(await runBotServiceCommand(['bot', 'restart', 'Test'], opts), 1);
  assert.match(errors.value(), /stored account/);
});

test('--dev-grants needs both dev credentials and never starts without them', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rh-cmd-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const saved = [process.env.RUNEHIVE_DEV_ACCOUNT, process.env.RUNEHIVE_DEV_PASSWORD];
  delete process.env.RUNEHIVE_DEV_ACCOUNT;
  delete process.env.RUNEHIVE_DEV_PASSWORD;
  t.after(() => {
    if (saved[0] !== undefined) process.env.RUNEHIVE_DEV_ACCOUNT = saved[0];
    if (saved[1] !== undefined) process.env.RUNEHIVE_DEV_PASSWORD = saved[1];
  });
  const errors = stream();
  const options = { root, output: stream(), errors, input: { isTTY: false } };
  assert.equal(await runBotServiceCommand(['start', '--monitor', '--dev-grants'], options), 1);
  assert.match(errors.value(), /RUNEHIVE_DEV_ACCOUNT/);
  assert.equal(await runBotServiceCommand(['status'], options), 1, 'no service was started');
});
