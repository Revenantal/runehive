import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { chmod, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import {
  accountsPath,
  listAccounts,
  removeAccount,
  saveAccount,
  storedPassword,
} from '../../tools/bot-service/accounts.mjs';

test('stores accounts owner-only, matches names case-insensitively and lists names only', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rh-acct-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.deepEqual(listAccounts(root), []);
  saveAccount(root, 'Test', 'sample1');
  saveAccount(root, 'adrian', 'sample2');
  saveAccount(root, 'test', 'sample3');
  assert.equal((await stat(accountsPath(root))).mode & 0o777, 0o600);
  assert.deepEqual(listAccounts(root), ['adrian', 'test']);
  assert.equal(storedPassword(root, 'TEST'), 'sample3');
  assert.equal(storedPassword(root, 'nobody'), undefined);
  assert.equal(removeAccount(root, 'adrian'), true);
  assert.equal(removeAccount(root, 'adrian'), false);
});

test('refuses unsafe files and invalid input', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rh-acct-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.throws(() => saveAccount(root, 'bad/name', 'x'), { message: 'UNSUPPORTED_ACCOUNT_NAME' });
  assert.throws(() => saveAccount(root, 'ok', ''), { message: 'INVALID_PASSWORD' });
  saveAccount(root, 'ok', 'x');
  await chmod(accountsPath(root), 0o644);
  assert.throws(() => storedPassword(root, 'ok'), { message: 'UNSAFE_ACCOUNT_FILE' });
  await chmod(accountsPath(root), 0o600);
  await writeFile(accountsPath(root), '[]', { mode: 0o600 });
  assert.throws(() => listAccounts(root), { message: 'INVALID_ACCOUNT_FILE' });
});
