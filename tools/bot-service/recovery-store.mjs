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
import { randomUUID } from 'node:crypto';
import {
  classifyChatOutcome,
  classifyInteractionOutcome,
  validateInteractionIntent,
  classifyWalkOutcome,
  validStoredAction,
  validStoredObservation,
  validateChatIntent,
  validateWalkIntent,
} from './recovery-actions.mjs';

const validName = /^[a-z0-9]+(?: [a-z0-9]+)*$/;
const validRun = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

/** Interaction categories whose request carries its own route, so it governs the movement. */
const movementCategories = new Set(['npc', 'location', 'location-level-up', 'ground-item']);

/**
 * Whether every pending action is a walk whose scene evidence was lost after it was sent. Such a
 * walk has no side effect beyond where the character stands, which any later action observes, so
 * it never blocks another action; a later request supersedes it.
 */
function onlyInterruptedWalks(marker) {
  return (
    marker.pending.length < 4 &&
    marker.pending.every((item) => item.kind === 'walk' && item.interrupted === true)
  );
}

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
    const legacy =
      value?.schemaVersion === 1 &&
      Object.keys(value).sort().join(',') === 'name,run,schemaVersion';
    const current =
      [2, 3].includes(value?.schemaVersion) &&
      Object.keys(value).sort().join(',') ===
        'dropped,name,observations,pending,recent,run,schemaVersion' &&
      Array.isArray(value.pending) &&
      value.pending.length <= 32 &&
      value.pending.every(
        (item) =>
          validStoredAction(item, false) && (value.schemaVersion === 3 || item.kind === 'walk'),
      ) &&
      Array.isArray(value.recent) &&
      value.recent.length <= 64 &&
      value.recent.every(
        (item) =>
          validStoredAction(item, true) && (value.schemaVersion === 3 || item.kind === 'walk'),
      ) &&
      Array.isArray(value.observations) &&
      value.observations.length <= 64 &&
      value.observations.every(
        (item) =>
          validStoredObservation(item) &&
          value.pending.some(
            (action) =>
              action.kind === 'walk' &&
              action.id === item.actionId &&
              action.target.x === item.tile.x &&
              action.target.z === item.tile.z &&
              action.target.level === item.tile.level,
          ),
      ) &&
      Number.isSafeInteger(value.dropped) &&
      value.dropped >= 0 &&
      new Set([...value.pending, ...value.recent].map((item) => item.id)).size ===
        value.pending.length + value.recent.length;
    if ((!legacy && !current) || value.name !== name || !validRun.test(value.run))
      throw new Error('INVALID_RECOVERY_STORE');
    return value;
  }
  /** Atomically replaces a marker and synchronizes the directory before acknowledging. */
  function replace(name, value) {
    const staging = path.join(directory, 'staging');
    mkdirSync(staging, { recursive: true, mode: 0o700 });
    const stat = lstatSync(staging);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      stat.mode & 0o077 ||
      (process.getuid && stat.uid !== process.getuid())
    )
      throw new Error('UNSAFE_RECOVERY_STORE');
    const temp = path.join(staging, `${randomUUID()}.tmp`);
    const fd = openSync(temp, 'wx', 0o600);
    try {
      writeFileSync(fd, `${JSON.stringify(value)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, fileFor(name));
    syncDirectory();
    const stagingFd = openSync(staging, 'r');
    try {
      fsyncSync(stagingFd);
    } finally {
      closeSync(stagingFd);
    }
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
        writeFileSync(
          fd,
          `${JSON.stringify({ schemaVersion: 3, name, run, pending: [], recent: [], observations: [], dropped: 0 })}\n`,
        );
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      syncDirectory();
    },
    beginWalk(name, run, id, target) {
      const prior = read(name);
      if (!prior || prior.run !== run || ![2, 3].includes(prior.schemaVersion))
        throw new Error('RECOVERY_CHANGED');
      const action = validateWalkIntent(id, target);
      // Only walks that lost scene evidence mid-way may be followed by another walk, which then
      // supersedes them; every other pending action blocks a new one.
      const interruptedOnly =
        prior.pending.length < 4 &&
        prior.pending.every((item) => item.kind === 'walk' && item.interrupted === true);
      if (!interruptedOnly || prior.recent.some((item) => item.id === id))
        throw new Error('ACTION_RECOVERY_REQUIRED');
      replace(name, { ...prior, pending: [...prior.pending, action] });
    },
    interruptWalk(name, run, id) {
      const prior = read(name);
      if (!prior || prior.run !== run || ![2, 3].includes(prior.schemaVersion))
        throw new Error('RECOVERY_CHANGED');
      const action = prior.pending.find((item) => item.id === id && item.kind === 'walk');
      if (!action) throw new Error('RECOVERY_CHANGED');
      // This request was sent, so the server's movement now follows it and any earlier interrupted
      // walk is superseded; only this one stays pending for crash recovery.
      const superseded = prior.pending.filter(
        (item) => item.id !== id && item.interrupted === true,
      );
      const recent = [
        ...prior.recent,
        ...superseded.map((item) => ({
          id: item.id,
          kind: 'walk',
          target: item.target,
          result: { status: 'superseded', reason: 'later-walk-request-sent', requestSent: true },
        })),
      ];
      const dropped = prior.dropped + Math.max(0, recent.length - 64);
      while (recent.length > 64) recent.shift();
      const cleared = new Set(superseded.map((item) => item.id));
      replace(name, {
        ...prior,
        pending: prior.pending
          .filter((item) => !cleared.has(item.id))
          .map((item) => (item.id === id ? { ...item, interrupted: true } : item)),
        recent,
        dropped,
      });
      return true;
    },
    finishWalk(name, run, id, outcome) {
      const prior = read(name);
      if (!prior || prior.run !== run || ![2, 3].includes(prior.schemaVersion))
        throw new Error('RECOVERY_CHANGED');
      const action = prior.pending.find((item) => item.id === id && item.kind === 'walk');
      if (!action) throw new Error('RECOVERY_CHANGED');
      const result = classifyWalkOutcome(outcome);
      if (!result) return false;
      // An observed arrival after earlier interrupted walks shows the later request governed the
      // character's movement; a request that was never sent leaves them unresolved.
      const superseded =
        result.status === 'completed'
          ? prior.pending.filter((item) => item.id !== id && item.interrupted === true)
          : [];
      const recent = [
        ...prior.recent,
        ...superseded.map((item) => ({
          id: item.id,
          kind: 'walk',
          target: item.target,
          result: {
            status: 'superseded',
            reason: 'later-walk-arrival-observed',
            requestSent: true,
          },
        })),
        { ...action, result },
      ];
      const dropped = prior.dropped + Math.max(0, recent.length - 64);
      while (recent.length > 64) recent.shift();
      const cleared = new Set([id, ...superseded.map((item) => item.id)]);
      replace(name, {
        ...prior,
        pending: prior.pending.filter((item) => !cleared.has(item.id)),
        recent,
        dropped,
      });
      return true;
    },
    beginChat(name, run, id) {
      const prior = read(name);
      if (!prior || prior.run !== run || prior.schemaVersion !== 3)
        throw new Error('RECOVERY_CHANGED');
      const action = validateChatIntent(id);
      if (!onlyInterruptedWalks(prior) || prior.recent.some((item) => item.id === id))
        throw new Error('ACTION_RECOVERY_REQUIRED');
      replace(name, { ...prior, pending: [...prior.pending, action] });
    },
    finishChat(name, run, id, outcome) {
      const prior = read(name);
      if (!prior || prior.run !== run || prior.schemaVersion !== 3)
        throw new Error('RECOVERY_CHANGED');
      const action = prior.pending.find((item) => item.id === id && item.kind === 'say');
      if (!action) throw new Error('RECOVERY_CHANGED');
      const result = classifyChatOutcome(outcome);
      if (!result) return false;
      const recent = [...prior.recent, { ...action, result }];
      const dropped = prior.dropped + (recent.length > 64 ? 1 : 0);
      if (recent.length > 64) recent.shift();
      replace(name, {
        ...prior,
        pending: prior.pending.filter((item) => item.id !== id),
        recent,
        dropped,
      });
      return true;
    },
    beginInteraction(name, run, id, category) {
      const prior = read(name);
      if (!prior || prior.run !== run || prior.schemaVersion !== 3)
        throw new Error('RECOVERY_CHANGED');
      const action = validateInteractionIntent(id, category);
      if (!onlyInterruptedWalks(prior) || prior.recent.some((item) => item.id === id))
        throw new Error('ACTION_RECOVERY_REQUIRED');
      replace(name, { ...prior, pending: [...prior.pending, action] });
    },
    finishInteraction(name, run, id, outcome) {
      const prior = read(name);
      if (!prior || prior.run !== run || prior.schemaVersion !== 3)
        throw new Error('RECOVERY_CHANGED');
      const action = prior.pending.find((item) => item.id === id && item.kind === 'interact');
      if (!action) throw new Error('RECOVERY_CHANGED');
      const result = classifyInteractionOutcome(outcome);
      if (!result) return false;
      // An observed interaction's own request governed the character's movement, so it supersedes
      // earlier walks whose evidence was lost; an unsent or unknown one leaves them unresolved.
      // Only an interaction that sends a route of its own governs movement; an eat, deposit or
      // dialogue press does not, so it leaves the interrupted walks as they were recorded.
      const superseded =
        result.status === 'observed' && movementCategories.has(action.category)
          ? prior.pending.filter((item) => item.id !== id && item.interrupted === true)
          : [];
      const recent = [
        ...prior.recent,
        ...superseded.map((item) => ({
          id: item.id,
          kind: 'walk',
          target: item.target,
          result: {
            status: 'superseded',
            reason: 'later-interaction-observed',
            requestSent: true,
          },
        })),
        { ...action, result },
      ];
      const dropped = prior.dropped + Math.max(0, recent.length - 64);
      while (recent.length > 64) recent.shift();
      const cleared = new Set([id, ...superseded.map((item) => item.id)]);
      replace(name, {
        ...prior,
        pending: prior.pending.filter((item) => !cleared.has(item.id)),
        recent,
        dropped,
      });
      return true;
    },
    observePosition(name, recoveryRun, tile) {
      const prior = read(name);
      if (!prior || ![2, 3].includes(prior.schemaVersion) || !validRun.test(recoveryRun))
        return false;
      const target = prior.pending.find(
        (item) =>
          item.kind === 'walk' &&
          item.target.x === tile?.x &&
          item.target.z === tile?.z &&
          item.target.level === tile?.level,
      );
      if (
        !target ||
        prior.observations.some(
          (item) => item.actionId === target.id && item.observationRun === recoveryRun,
        )
      )
        return false;
      if (prior.observations.length >= 64) return false;
      const observation = {
        actionId: target.id,
        observationRun: recoveryRun,
        kind: 'destination-observed',
        tile: { ...target.target },
      };
      replace(name, { ...prior, observations: [...prior.observations, observation] });
      return true;
    },
    clear(name, run) {
      const prior = read(name);
      // Interrupted walks are archived with the marker as they were recorded, never given an
      // invented outcome; any other pending action still needs a person to review it.
      const interruptedOnly =
        prior &&
        [2, 3].includes(prior.schemaVersion) &&
        prior.pending.length > 0 &&
        onlyInterruptedWalks(prior);
      if (
        !prior ||
        prior.run !== run ||
        ([2, 3].includes(prior.schemaVersion) && prior.pending.length && !interruptedOnly)
      )
        throw new Error('RECOVERY_CHANGED');
      if (
        [2, 3].includes(prior.schemaVersion) &&
        (prior.recent.length || prior.dropped || interruptedOnly)
      ) {
        const completed = path.join(directory, 'completed');
        mkdirSync(completed, { recursive: true, mode: 0o700 });
        const stat = lstatSync(completed);
        if (
          !stat.isDirectory() ||
          stat.isSymbolicLink() ||
          stat.mode & 0o077 ||
          (process.getuid && stat.uid !== process.getuid())
        )
          throw new Error('UNSAFE_RECOVERY_STORE');
        const destination = path.join(
          completed,
          `${path.basename(fileFor(name), '.json')}-${run}.json`,
        );
        try {
          lstatSync(destination);
          throw new Error('RECOVERY_CHANGED');
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        renameSync(fileFor(name), destination);
        const fd = openSync(completed, 'r');
        try {
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
      } else unlinkSync(fileFor(name));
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
        .filter((entry) => !['acknowledged', 'completed', 'staging'].includes(entry))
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
