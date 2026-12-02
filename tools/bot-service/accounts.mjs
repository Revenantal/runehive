import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const namePattern = /^[A-Za-z0-9_ ]{1,12}$/;

/** Returns the Git-ignored, owner-only account file location. */
export function accountsPath(root) {
  return path.join(root, '.runehive', 'accounts.json');
}

/** Refuses a file that other users could read or that is not a regular file we own. */
function checkFile(file) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0)
    throw new Error('UNSAFE_ACCOUNT_FILE');
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid())
    throw new Error('UNSAFE_ACCOUNT_FILE');
}

/** Reads all stored accounts; a missing file means none. */
function load(root) {
  const file = accountsPath(root);
  try {
    checkFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new Error('INVALID_ACCOUNT_FILE');
  return data;
}

/** Lists stored account names only, never passwords. */
export function listAccounts(root) {
  return Object.keys(load(root)).sort();
}

/** Returns the stored password for an exact approved account name, or undefined. */
export function storedPassword(root, name) {
  const data = load(root);
  const key = Object.keys(data).find((item) => item.toLowerCase() === name.toLowerCase());
  return key !== undefined && typeof data[key] === 'string' ? data[key] : undefined;
}

/** Stores or replaces one account with an atomic, owner-only write. */
export function saveAccount(root, name, password) {
  if (typeof name !== 'string' || !namePattern.test(name))
    throw new Error('UNSUPPORTED_ACCOUNT_NAME');
  if (typeof password !== 'string' || password.length < 1 || password.length > 20)
    throw new Error('INVALID_PASSWORD');
  const data = load(root);
  for (const key of Object.keys(data))
    if (key.toLowerCase() === name.toLowerCase()) delete data[key];
  data[name] = password;
  const directory = path.dirname(accountsPath(root));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = `${accountsPath(root)}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  chmodSync(temporary, 0o600);
  renameSync(temporary, accountsPath(root));
}

/** Removes one stored account. */
export function removeAccount(root, name) {
  const data = load(root);
  const key = Object.keys(data).find((item) => item.toLowerCase() === String(name).toLowerCase());
  if (key === undefined) return false;
  delete data[key];
  const temporary = `${accountsPath(root)}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, accountsPath(root));
  return true;
}
