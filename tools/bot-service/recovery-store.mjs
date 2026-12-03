import { createHash } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

const validName = /^[a-z0-9]+(?: [a-z0-9]+)*$/;
const validRun = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

/** An owner-only, fail-closed marker written before any worker may connect. */
export function createRecoveryStore(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const directoryStat = lstatSync(directory);
  if (
    !directoryStat.isDirectory() ||
    directoryStat.isSymbolicLink() ||
    directoryStat.mode & 0o077 ||
    (process.getuid && directoryStat.uid !== process.getuid())
  )
    throw new Error('UNSAFE_RECOVERY_STORE');
  /** Derives a private marker filename from a canonical account name. */
  function fileFor(name) {
    if (typeof name !== 'string' || name.length > 12 || !validName.test(name))
      throw new Error('UNSUPPORTED_ACCOUNT_NAME');
    return path.join(directory, `${createHash('sha256').update(name).digest('hex')}.json`);
  }
  /** Persists directory entry changes before returning. */
  function syncDirectory() {
    const fd = openSync(directory, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }
  /** Validates an existing marker or returns null when absent. */
  function read(name) {
    const file = fileFor(name);
    let stat;
    try {
      stat = lstatSync(file);
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.mode & 0o077 ||
      (process.getuid && stat.uid !== process.getuid())
    )
      throw new Error('UNSAFE_RECOVERY_STORE');
    let value;
    try {
      value = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw new Error('INVALID_RECOVERY_STORE');
    }
    if (
      !value ||
      Object.keys(value).sort().join(',') !== 'name,run,schemaVersion' ||
      value.schemaVersion !== 1 ||
      value.name !== name ||
      !validRun.test(value.run)
    )
      throw new Error('INVALID_RECOVERY_STORE');
    return value;
  }
  return Object.freeze({
    read,
    reserve(name, run) {
      if (!validRun.test(run)) throw new Error('INVALID_RECOVERY_STORE');
      const file = fileFor(name);
      let fd;
      try {
        fd = openSync(file, 'wx', 0o600);
      } catch (error) {
        if (error.code === 'EEXIST') throw new Error('RECOVERY_REQUIRED', { cause: error });
        throw error;
      }
      try {
        writeFileSync(fd, `${JSON.stringify({ schemaVersion: 1, name, run })}\n`);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      syncDirectory();
    },
    clear(name, run) {
      const prior = read(name);
      if (!prior || prior.run !== run) throw new Error('RECOVERY_CHANGED');
      unlinkSync(fileFor(name));
      syncDirectory();
    },
    acknowledge(name, run) {
      const prior = read(name);
      if (!prior || prior.run !== run) throw new Error('RECOVERY_CHANGED');
      const archive = path.join(directory, 'acknowledged');
      mkdirSync(archive, { mode: 0o700, recursive: true });
      const stat = lstatSync(archive);
      if (
        !stat.isDirectory() ||
        stat.isSymbolicLink() ||
        stat.mode & 0o077 ||
        (process.getuid && stat.uid !== process.getuid())
      )
        throw new Error('UNSAFE_RECOVERY_STORE');
      const destination = path.join(
        archive,
        `${path.basename(fileFor(name), '.json')}-${run}.json`,
      );
      try {
        lstatSync(destination);
        throw new Error('RECOVERY_CHANGED');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      renameSync(fileFor(name), destination);
      const fd = openSync(archive, 'r');
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      syncDirectory();
    },
    list() {
      return readdirSync(directory)
        .filter((entry) => entry !== 'acknowledged')
        .map((entry) => {
          if (!/^[a-f0-9]{64}\.json$/.test(entry)) throw new Error('INVALID_RECOVERY_STORE');
          const file = path.join(directory, entry);
          const stat = lstatSync(file);
          if (
            !stat.isFile() ||
            stat.isSymbolicLink() ||
            stat.mode & 0o077 ||
            (process.getuid && stat.uid !== process.getuid())
          )
            throw new Error('UNSAFE_RECOVERY_STORE');
          let data;
          try {
            data = JSON.parse(readFileSync(file, 'utf8'));
          } catch {
            throw new Error('INVALID_RECOVERY_STORE');
          }
          if (typeof data?.name !== 'string' || path.basename(fileFor(data.name)) !== entry)
            throw new Error('INVALID_RECOVERY_STORE');
          return read(data.name);
        });
    },
  });
}
