import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync, realpathSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { admitScript } from './admission.mjs';
import { sendSource } from './source-pipe.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const childPath = path.join(here, 'child.mjs');
const probePath = path.join(here, 'probe.mjs');
const helpersPath = path.resolve(here, '..', 'headless-client', 'script-helpers.mjs');
const repoRoot = path.resolve(here, '..', '..');
// Address-space limits include V8 reservations, not just resident memory. The limit is fixed
// on the host and inherited by bwrap and Node; no script API can change the limit.
const addressSpaceBytes = 1536 * 1024 * 1024;

/** Perception views mirrored into the sealed child; each is plain, copied, read-only data. */
const viewNames = [
  'position',
  'inventory',
  'skills',
  'runEnergy',
  'runMode',
  'containers',
  'isIdle',
  'localAnimation',
  'npcs',
  'groundItems',
  'interfaces',
  'mainInterface',
  'dialogue',
  'nearbyLocations',
  'nearbyObjects',
  'navigationProgress',
];
/** Log views the child filters itself by sequence number. */
const logNames = ['messages', 'publicChat', 'levelChanges', 'localHitmarks'];
/** Typed action requests the host validates and performs. */
const actionArities = Object.freeze({
  say: 1,
  walkTo: 1,
  interact: 2,
  interactNpc: 2,
  continueDialogue: 0,
  chooseDialogue: 1,
  pressMainButton: 1,
  setRunMode: 1,
  setBankMode: 1,
  scrollContainer: 2,
  interactContainer: 1,
  withdrawX: 2,
  interactInventory: 1,
  useInventoryOnInventory: 2,
  navigateTo: 1,
  cancelNavigation: 0,
});
const actionNames = Object.keys(actionArities);

/** Accepts only a bounded observed-message cursor and optional observed inventory slot. */
function validInteractionGuard(guard) {
  if (!guard || typeof guard !== 'object' || Array.isArray(guard)) return false;
  if (!['item,messageAfter', 'messageAfter'].includes(Object.keys(guard).sort().join(',')))
    return false;
  if (!Number.isSafeInteger(guard.messageAfter) || guard.messageAfter < 0) return false;
  if (guard.item === undefined) return true;
  const item = guard.item;
  return Boolean(
    item &&
    typeof item === 'object' &&
    !Array.isArray(item) &&
    Object.keys(item).sort().join(',') === 'component,item,slot' &&
    [3214, 1688].includes(item.component) &&
    Number.isSafeInteger(item.slot) &&
    item.slot >= 0 &&
    Number.isSafeInteger(item.item) &&
    item.item >= 0,
  );
}

export const defaultLimits = Object.freeze({
  /** Wall-clock deadline for the whole script. */
  deadlineMs: 30 * 60 * 1000,
  /** Old-space cap for the child's JavaScript heap. */
  memoryMb: 128,
  /** Action requests allowed per rolling second, and in total. */
  callsPerSecond: 20,
  totalCalls: 5000,
  /** All inbound protocol messages, including calls, cancellation and completion. */
  messagesPerSecond: 80,
  totalMessages: 12000,
  /** Largest message line accepted from the child. */
  messageBytes: 64 * 1024,
  /** Largest view update sent to the child; bigger views are withheld. */
  viewBytes: 512 * 1024,
  /** Longest a single action may wait for its outcome. */
  actionTimeoutMs: 120000,
  /** Largest event passed to an event script. */
  eventBytes: 16 * 1024,
  /** View refresh interval. */
  viewIntervalMs: 100,
});

/** Builds the bwrap argument list that seals a Node child with read access to only `files`. */
function sealArguments(files, nodeArguments, sourcePipe = false) {
  const binds = files.flatMap(([from, to]) => ['--ro-bind', from, to]);
  return [
    '--unshare-all',
    '--die-with-parent',
    '--clearenv',
    '--ro-bind',
    '/usr',
    '/usr',
    '--symlink',
    'usr/lib',
    '/lib',
    '--symlink',
    'usr/lib64',
    '/lib64',
    '--symlink',
    'usr/bin',
    '/bin',
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--tmpfs',
    '/tmp',
    ...binds,
    ...(sourcePipe ? ['--ro-bind-data', '3', '/wall/script.mjs'] : []),
    '/usr/bin/node',
    '--permission',
    '--allow-fs-read=/wall',
    '--disallow-code-generation-from-strings',
    ...nodeArguments,
  ];
}

/** Applies a hard and soft OS address-space limit before entering the unchanged wall. */
function limitedArguments(files, nodeArguments, sourcePipe = false) {
  return [
    `--as=${addressSpaceBytes}`,
    '--',
    '/usr/bin/bwrap',
    ...sealArguments(files, nodeArguments, sourcePipe),
  ];
}

/** Whether the wall's prerequisites exist on this machine. */
export function wallSupported() {
  if (process.platform !== 'linux') return { ok: false, reason: 'WALL_REQUIRES_LINUX' };
  try {
    accessSync('/usr/bin/bwrap', constants.X_OK);
    accessSync('/usr/bin/prlimit', constants.X_OK);
    accessSync('/usr/bin/node', constants.X_OK);
  } catch {
    return { ok: false, reason: 'WALL_REQUIRES_BWRAP_PRLIMIT_AND_USR_BIN_NODE' };
  }
  return { ok: true };
}

let checked;
/**
 * Proves the wall blocks files, spawning, workers, killing the host, sockets and code generation,
 * and has an empty environment. Generated scripts must not run unless this passes.
 */
export function wallSelfCheck() {
  checked ??= (async () => {
    const supported = wallSupported();
    if (!supported.ok) return supported;
    const server = net.createServer((socket) => socket.destroy());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    let reached = false;
    server.on('connection', () => {
      reached = true;
    });
    try {
      const output = await new Promise((resolve) => {
        const child = spawn(
          '/usr/bin/prlimit',
          limitedArguments(
            [[probePath, '/wall/probe.mjs']],
            ['/wall/probe.mjs', String(process.pid), String(port), repoRoot],
          ),
          { stdio: ['ignore', 'pipe', 'ignore'], env: {} },
        );
        let text = '';
        // A launch error still emits `close`; treat the missing self-check output as failure.
        child.on('error', () => {});
        child.stdout.on('data', (chunk) => {
          if (text.length < 4096) text += chunk;
        });
        const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
        child.once('close', () => {
          clearTimeout(timer);
          resolve(text);
        });
      });
      let result;
      try {
        result = JSON.parse(output.trim().split('\n').pop() ?? '');
      } catch {
        return { ok: false, reason: 'WALL_SELF_CHECK_FAILED' };
      }
      if (
        reached ||
        result.control !== true ||
        result.envKeys !== 0 ||
        !Array.isArray(result.escaped) ||
        result.escaped.length
      )
        return { ok: false, reason: 'WALL_SELF_CHECK_FAILED', escaped: result.escaped ?? null };
      return { ok: true };
    } finally {
      server.close();
    }
  })();
  return checked;
}

/** Copies a perception view as plain JSON, or undefined if it cannot be serialized. */
function plain(read, limit) {
  try {
    const text = JSON.stringify(read());
    return text !== undefined && Buffer.byteLength(text, 'utf8') <= limit
      ? JSON.parse(text)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Runs one script file inside the sealed wall against a host `player`. Resolves with
 * `{ status, reason }`, where status is `finished`, `failed`, `cancelled` or `killed`.
 * The wall refuses to run (rejects) unless its self-check passes.
 */
export async function runSealedScript(options) {
  return runInWall(options);
}

/** Validates one bounded source snapshot and executes precisely its bytes inside the wall. */
export async function runValidatedSealedScript(options) {
  if (options.signal?.aborted) return { status: 'cancelled', reason: 'cancelled' };
  let source;
  try {
    source = await admitScript(options.scriptPath, options.signal);
  } catch (error) {
    if (error.message === 'SCRIPT_ADMISSION_CANCELLED')
      return { status: 'cancelled', reason: 'cancelled' };
    throw error;
  }
  if (options.signal?.aborted) return { status: 'cancelled', reason: 'cancelled' };
  return runInWall(options, source);
}

/** Runs either a fixed sample path or an already validated source snapshot. */
async function runInWall({ scriptPath, player, signal, event, limits = {} }, source) {
  const config = { ...defaultLimits, ...limits };
  // An event is untrusted game data: copy it as bounded plain JSON, never a live object.
  const eventCopy = event === undefined ? undefined : plain(() => event, config.eventBytes);
  if (event !== undefined && eventCopy === undefined) throw new Error('INVALID_EVENT');
  const check = wallSelfCheck();
  let checkedWall;
  if (source !== undefined && signal) {
    const cancelled = Symbol('cancelled');
    let abort;
    const cancellation = new Promise((resolve) => {
      abort = () => resolve(cancelled);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    });
    try {
      checkedWall = await Promise.race([check, cancellation]);
    } finally {
      signal.removeEventListener('abort', abort);
    }
    if (checkedWall === cancelled || signal.aborted)
      return { status: 'cancelled', reason: 'cancelled' };
  } else {
    checkedWall = await check;
  }
  if (!checkedWall.ok) throw new Error(checkedWall.reason);
  const script = source === undefined ? realpathSync(scriptPath) : undefined;
  if (script !== undefined && !existsSync(script)) throw new Error('SCRIPT_NOT_FOUND');
  const available = (name) => typeof player[name] === 'function';
  const views = viewNames.filter(available);
  const actions = actionNames.filter(available);
  const child = spawn(
    '/usr/bin/prlimit',
    limitedArguments(
      [
        [childPath, '/wall/child.mjs'],
        [helpersPath, '/wall/helpers.mjs'],
        ...(script === undefined ? [] : [[script, '/wall/script.mjs']]),
      ],
      [`--max-old-space-size=${config.memoryMb}`, '/wall/child.mjs', '/wall/script.mjs'],
      source !== undefined,
    ),
    {
      stdio: source === undefined ? ['pipe', 'pipe', 'ignore'] : ['pipe', 'pipe', 'ignore', 'pipe'],
      env: {},
    },
  );
  let outcome = null;
  let accepting = true;
  let pendingActions = 0;
  let lastCallId = 0;
  const activeActions = new Set();
  const actionControllers = new Map();
  let calls = 0;
  let messages = 0;
  const recent = [];
  const recentMessages = [];
  let buffer = '';
  let last = '';
  const controller = new AbortController();
  const finish = (status, reason) => {
    accepting = false;
    // Abort host observation, not the in-game action. A sent request with no completion evidence
    // remains unknown and recovery-gated; aborting a wait never proves the game stopped it.
    controller.abort();
    outcome ??= { status, reason };
    child.kill('SIGKILL');
  };
  if (source !== undefined)
    sendSource(child.stdio[3], source, () => finish('killed', 'SOURCE_PIPE_FAILED'));
  const write = (message) => {
    if (!child.stdin.writable) return;
    const line = `${JSON.stringify(message)}\n`;
    if (child.stdin.writableLength + Buffer.byteLength(line, 'utf8') > 8 * 1024 * 1024) {
      finish('killed', 'HOST_BACKPRESSURE');
      return;
    }
    child.stdin.write(line);
  };
  const snapshot = () => {
    const snapshotViews = {};
    for (const name of views) {
      const value = plain(() => player[name](), config.viewBytes);
      if (value !== undefined) snapshotViews[name] = value;
    }
    for (const name of logNames) {
      const value = plain(() => player[name](0), config.viewBytes);
      if (value !== undefined) snapshotViews[name] = value;
    }
    return snapshotViews;
  };
  const push = () => {
    const next = JSON.stringify(snapshot());
    if (next !== last) {
      last = next;
      write({ t: 'view', views: JSON.parse(next) });
    }
  };
  /** Handles one validated action request from the child. */
  async function act(message) {
    if (!accepting || controller.signal.aborted) return;
    const { id, method, args } = message;
    if (
      !Number.isSafeInteger(id) ||
      id <= lastCallId ||
      !actions.includes(method) ||
      !Array.isArray(args) ||
      (args.length !== actionArities[method] &&
        !(
          [
            'interact',
            'interactNpc',
            'continueDialogue',
            'chooseDialogue',
            'interactContainer',
            'withdrawX',
            'useInventoryOnInventory',
          ].includes(method) && args.length === actionArities[method] + 1
        ))
    )
      return finish('killed', 'INVALID_REQUEST');
    if (
      method === 'scrollContainer' &&
      !args.every((value) => Number.isSafeInteger(value) && value >= 0 && value <= 65535)
    )
      return finish('killed', 'INVALID_REQUEST');
    const trailing = args.length > actionArities[method] ? args.at(-1) : undefined;
    if (trailing !== undefined) {
      if (!trailing || typeof trailing !== 'object' || Array.isArray(trailing))
        return finish('killed', 'INVALID_REQUEST');
      const keys = Object.keys(trailing).sort();
      if (
        (method === 'interact' &&
          !(
            (keys.join(',') === 'until' &&
              ['location-changed', 'main-interface-changed'].includes(trailing.until)) ||
            (keys.join(',') === 'approach' && trailing.approach === false) ||
            (keys.join(',') === 'approach,until' &&
              trailing.approach === false &&
              ['location-changed', 'main-interface-changed'].includes(trailing.until)) ||
            (keys.join(',') === 'approach,guard,until' &&
              trailing.approach === false &&
              validInteractionGuard(trailing.guard) &&
              ['location-changed', 'main-interface-changed'].includes(trailing.until)) ||
            (keys.join(',') === 'approach,continueLevelUp,guard,until' &&
              trailing.approach === false &&
              trailing.continueLevelUp === 'woodcutting' &&
              trailing.until === 'location-changed' &&
              validInteractionGuard(trailing.guard))
          )) ||
        (method === 'interactNpc' &&
          (keys.join(',') !== 'until' || trailing.until !== 'main-interface-changed')) ||
        (['useInventoryOnInventory', 'interactContainer', 'withdrawX'].includes(method) &&
          (keys.join(',') !== 'messageAfter' || !validInteractionGuard(trailing))) ||
        (method === 'continueDialogue' &&
          (![
            'choices,interfaceId,page,speaker',
            'choices,interfaceId,messageAfter,page,speaker',
          ].includes(keys.join(',')) ||
            (trailing.messageAfter !== undefined &&
              (!Number.isSafeInteger(trailing.messageAfter) || trailing.messageAfter < 0)) ||
            !Number.isSafeInteger(trailing.page) ||
            !Number.isSafeInteger(trailing.interfaceId) ||
            trailing.speaker !== 'none' ||
            trailing.choices !== null)) ||
        (method === 'chooseDialogue' &&
          (!['page,text', 'messageAfter,page,text'].includes(keys.join(',')) ||
            (trailing.messageAfter !== undefined &&
              (!Number.isSafeInteger(trailing.messageAfter) || trailing.messageAfter < 0)) ||
            !Number.isSafeInteger(trailing.page) ||
            typeof trailing.text !== 'string'))
      )
        return finish('killed', 'INVALID_REQUEST');
    } else if (args.length > actionArities[method]) return finish('killed', 'INVALID_REQUEST');
    lastCallId = id;
    const now = Date.now();
    while (recent.length && recent[0] < now - 1000) recent.shift();
    recent.push(now);
    calls++;
    if (recent.length > config.callsPerSecond || calls > config.totalCalls)
      return finish('killed', 'QUOTA_EXCEEDED');
    const actionController = new AbortController();
    actionControllers.set(id, actionController);
    const waitsForLocationChange = method === 'interact' && trailing?.until === 'location-changed';
    const signals = [controller.signal, actionController.signal];
    if (!waitsForLocationChange) signals.push(AbortSignal.timeout(config.actionTimeoutMs));
    const deadline = AbortSignal.any(signals);
    pendingActions++;
    try {
      const value =
        method === 'cancelNavigation'
          ? await player.cancelNavigation()
          : method === 'scrollContainer'
            ? player
                .containers?.()
                ?.containers?.some((container) => container.component === args[0])
              ? await player.scrollContainer(...args)
              : null
            : trailing === undefined
              ? await player[method](...args, deadline)
              : await player[method](...args.slice(0, -1), deadline, trailing);
      if (accepting) {
        // The result must not overtake the host's current perception in the child stream.
        push();
        if (accepting)
          write({ t: 'resp', id, ok: true, value: JSON.parse(JSON.stringify(value ?? null)) });
      }
    } catch {
      if (accepting) write({ t: 'resp', id, ok: false, error: 'REQUEST_REFUSED' });
    } finally {
      actionControllers.delete(id);
      pendingActions--;
    }
  }
  // A launch error still emits `close` and becomes CHILD_FAILED, never an unsealed fallback.
  child.on('error', () => {});
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    if (!accepting) return;
    buffer += chunk;
    if (Buffer.byteLength(buffer, 'utf8') > config.messageBytes && !buffer.includes('\n'))
      return finish('killed', 'MESSAGE_TOO_LARGE');
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (Buffer.byteLength(line, 'utf8') > config.messageBytes)
        return finish('killed', 'MESSAGE_TOO_LARGE');
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return finish('killed', 'INVALID_MESSAGE');
      }
      if (!accepting) return;
      const now = Date.now();
      while (recentMessages.length && recentMessages[0] < now - 1000) recentMessages.shift();
      recentMessages.push(now);
      messages++;
      if (recentMessages.length > config.messagesPerSecond || messages > config.totalMessages)
        return finish('killed', 'MESSAGE_QUOTA_EXCEEDED');
      if (message?.t === 'call') {
        const action = act(message);
        activeActions.add(action);
        void action.finally(() => activeActions.delete(action));
      } else if (message?.t === 'cancel') {
        if (!Number.isSafeInteger(message.id) || message.id <= 0 || message.id > lastCallId)
          return finish('killed', 'INVALID_REQUEST');
        actionControllers.get(message.id)?.abort();
      } else if (message?.t === 'done') {
        if (pendingActions) return finish('killed', 'PENDING_ACTIONS');
        if (typeof message.ok !== 'boolean') return finish('killed', 'INVALID_MESSAGE');
        const value = message.value;
        if (
          value !== undefined &&
          (!message.ok ||
            !value ||
            typeof value !== 'object' ||
            Array.isArray(value) ||
            Object.keys(value).some((key) => !['status', 'message'].includes(key)) ||
            (value.status !== undefined &&
              (typeof value.status !== 'string' || value.status.length > 100)) ||
            (value.message !== undefined &&
              (typeof value.message !== 'string' || value.message.length > 200)))
        )
          return finish('killed', 'INVALID_MESSAGE');
        accepting = false;
        outcome ??= message.ok
          ? { status: 'finished', reason: 'completed', ...(value === undefined ? {} : { value }) }
          : { status: 'failed', reason: 'script-error' };
      } else return finish('killed', 'INVALID_MESSAGE');
    }
  });
  child.stdin.on('error', () => {});
  const abort = () => {
    accepting = false;
    outcome ??= { status: 'cancelled', reason: 'cancelled' };
    controller.abort();
    write({ t: 'abort' });
    // Give the script a moment to wind down, then remove it.
    setTimeout(() => finish('cancelled', 'cancelled'), 3000).unref();
  };
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const deadlineTimer = setTimeout(() => finish('killed', 'DEADLINE'), config.deadlineMs);
  last = JSON.stringify(snapshot());
  write({
    t: 'init',
    names: views,
    actions,
    snapshot: JSON.parse(last),
    ...(eventCopy === undefined ? {} : { event: eventCopy }),
  });
  const interval = setInterval(push, config.viewIntervalMs);
  const code = await new Promise((resolve) =>
    child.once('close', (exit, termination) => resolve({ exit, termination })),
  );
  clearInterval(interval);
  clearTimeout(deadlineTimer);
  controller.abort();
  // A dead child is not evidence that a host action stopped. Keep the runner occupied until
  // outstanding requests settle; a non-cooperative action must not permit a new script.
  await Promise.allSettled([...activeActions]);
  signal?.removeEventListener('abort', abort);
  controller.abort();
  return outcome ?? { status: 'killed', reason: code.exit === 0 ? 'EXITED' : 'CHILD_FAILED' };
}
