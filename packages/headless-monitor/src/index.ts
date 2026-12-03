import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import type { IncomingMessage, ServerResponse } from 'node:http';

/** Session state supplied by the trusted character host. */
export type MonitorSessionStatus = 'waiting' | 'connecting' | 'active' | 'closed' | 'error';
/** A position observation without credentials or transport access. */
export type MonitorPosition =
  | Readonly<{ status: 'unknown' | 'stale' }>
  | Readonly<{ status: 'known'; tile: Readonly<{ x: number; z: number; level: number }> }>;
/** Explicit host-provided event severity; never inferred from event text. */
export type MonitorEventLevel = 'info' | 'success' | 'warning' | 'error';
/** The kind of thing an event reports, assigned by the host and used for filtering. */
export type MonitorEventType =
  | 'session'
  | 'position'
  | 'movement'
  | 'interaction'
  | 'message'
  | 'experience'
  | 'inventory'
  | 'script'
  | 'renderer'
  | 'human-input'
  | 'world'
  | 'error';
/**
 * Who produced an event: `script` for a call the running script made, `viewer` for a person's
 * input through the monitor, and `bot` for what the host itself observed or did (session
 * lifecycle, server evidence). An observed change is never attributed to a cause.
 */
export type MonitorEventSource = 'script' | 'bot' | 'viewer';
/** Bounded, sanitized key/value context for one event. */
export type MonitorEventDetails = Readonly<Record<string, string | number | boolean>>;
/** A bounded, sanitized timeline entry supplied by the host. */
export type MonitorEvent = Readonly<{
  /** Orders events within one run; not a game tick. */
  sequence: number;
  /** Monitor time in epoch milliseconds from the host's clock; not game time. */
  time: number;
  type: MonitorEventType;
  source: MonitorEventSource;
  name: string;
  details: MonitorEventDetails;
  level: MonitorEventLevel;
}>;
/** What a host supplies when reporting one event. */
export type MonitorEventInput = Readonly<{
  type: MonitorEventType;
  /** Defaults to `bot`. */
  source?: MonitorEventSource;
  name: string;
  details?: MonitorEventDetails;
  level?: MonitorEventLevel;
}>;
/** A single supervised character's read-only state, including a finished run until replaced. */
export type MonitorCharacter = Readonly<{
  id: string;
  label: string;
  /** Distinguishes successive runs that reuse one identifier. */
  run: number;
  routeKey?: string;
  session: MonitorSessionStatus;
  position: MonitorPosition;
  lastKnown: Readonly<{ x: number; z: number; level: number }> | null;
  renderer: 'loading' | 'available' | 'unavailable';
  stopped: boolean;
  stoppedAt: number | null;
  droppedEvents: number;
  devGrantsEnabled: boolean;
  devGrantUsed: boolean;
  debug: MonitorDebug;
  script: Readonly<{
    /** Empty when no script is running. */
    name: string;
    hash: string;
    source: string;
    step: string;
    /** Script names a person may choose from; empty when the host offers no choice. */
    choices: readonly string[];
  }>;
  eventScripts: MonitorEventScripts;
  events: readonly MonitorEvent[];
}>;
/** One event script the host offers, and whether this character has it equipped. */
export type MonitorEventScript = Readonly<{
  name: string;
  label: string;
  description: string;
  priority: 'normal' | 'emergency';
  /** What the host watches for, in words. */
  when: string;
  equipped: boolean;
  state: 'unequipped' | 'idle' | 'queued' | 'running';
  fires: number;
  suppressed: number;
  lastFiredAt: number | null;
}>;
/** The event scripts on offer and how many may be equipped at once. */
export type MonitorEventScripts = Readonly<{ slots: number; items: readonly MonitorEventScript[] }>;
/** Coalesced debugging observations, not proof of a currently executing line. */
export type MonitorDebug = Readonly<{
  enabled: boolean;
  status: 'off' | 'idle' | 'active' | 'unavailable';
  line: number | null;
  variables: string;
}>;
/** The current supervised characters, for the host and tests. */
export type MonitorSnapshot = Readonly<{
  version: number;
  characters: readonly MonitorCharacter[];
}>;
/** Host-only publisher scoped to a running character. */
export type CharacterPublisher = Readonly<{
  markDevGrant: () => void;
  setSession: (status: MonitorSessionStatus) => void;
  setPosition: (position: MonitorPosition) => void;
  setRendererUnavailable: () => void;
  setViewerAvailable: () => void;
  setStep: (step: string) => void;
  /** Shows the running script, or `null` after it stops. */
  setScript: (script: Readonly<{ name: string; source: string }> | null) => void;
  setDebug: (
    value: Readonly<{ status: 'active' | 'unavailable'; line: number | null; variables: string }>,
  ) => void;
  /** Shows the event scripts on offer and which are equipped. */
  setEventScripts: (value: MonitorEventScripts) => void;
  event: (input: MonitorEventInput) => void;
  record: (text: string, level?: MonitorEventLevel) => void;
}>;
/** Host-supplied settings; the clock is injected so the package never reads time itself. */
export type HeadlessMonitorOptions = Readonly<{ now: () => number }>;
/** The supervisor owns character lifecycles and a read-only HTTP handler. */
export type HeadlessMonitor = Readonly<{
  handle: (request: IncomingMessage, response: ServerResponse) => void;
  snapshot: () => MonitorSnapshot;
  runCharacter: <T>(
    character: Readonly<{
      id: string;
      label: string;
      routeKey?: string;
      script: Readonly<{ name: string; source: string }>;
      scriptChoices?: readonly string[];
      devGrantsEnabled?: boolean;
      debugEnabled?: boolean;
    }>,
    run: (publisher: CharacterPublisher) => Promise<T>,
  ) => Promise<T>;
  close: () => void;
}>;

const require = createRequire(import.meta.url);
const prism = readFileSync(require.resolve('prismjs/prism.js'));
const html = readFileSync(new URL('../web/index.html', import.meta.url));
const javascript = Buffer.from(
  stripTypeScriptTypes(readFileSync(new URL('../web/monitor.ts', import.meta.url), 'utf8')),
);
const css = readFileSync(new URL('../web/monitor.css', import.meta.url));
// Fixed Lucide assets; never resolve paths supplied by a request.
const icons = new Map(
  ['check', 'x', 'eye', 'timer', 'zap'].map((name) => [
    `/icons/${name}.svg`,
    readFileSync(require.resolve(`lucide-static/icons/${name}.svg`)),
  ]),
);
const eventTypes = new Set<MonitorEventType>([
  'session',
  'position',
  'movement',
  'interaction',
  'message',
  'experience',
  'inventory',
  'script',
  'renderer',
  'human-input',
  'world',
  'error',
]);
const sources = new Set<MonitorEventSource>(['script', 'bot', 'viewer']);
const levels = new Set<MonitorEventLevel>(['info', 'success', 'warning', 'error']);
const maximumEvents = 2000;
const maximumStopped = 8;
const statuses = new Set<MonitorSessionStatus>([
  'waiting',
  'connecting',
  'active',
  'closed',
  'error',
]);

/** Validates bounded host-provided text without interpreting it as HTML or code. */
function bounded(value: string, limit: number): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > limit)
    throw new Error('INVALID_MONITOR_TEXT');
  return value;
}

/** Copies a position after checking its supported wire-domain bounds. */
function positionCopy(position: MonitorPosition): MonitorPosition {
  if (!position || typeof position !== 'object') throw new Error('INVALID_MONITOR_POSITION');
  if (position.status === 'unknown' || position.status === 'stale')
    return { status: position.status };
  if (position.status !== 'known' || !position.tile) throw new Error('INVALID_MONITOR_POSITION');
  const { x, z, level } = position.tile;
  if (
    ![x, z, level].every(Number.isSafeInteger) ||
    x < 0 ||
    z < 0 ||
    x > 16383 ||
    z > 16383 ||
    level < 0 ||
    level > 3
  )
    throw new Error('INVALID_MONITOR_POSITION');
  return { status: 'known', tile: { x, z, level } };
}

/** Validates event details: a few short keys with scalar values and a bounded total size. */
function detailsCopy(details: MonitorEventDetails | undefined): MonitorEventDetails {
  if (details === undefined) return {};
  if (details === null || typeof details !== 'object' || Array.isArray(details))
    throw new Error('INVALID_MONITOR_DETAILS');
  const entries = Object.entries(details);
  if (entries.length > 12) throw new Error('INVALID_MONITOR_DETAILS');
  const copy: Record<string, string | number | boolean> = {};
  for (const [key, value] of entries) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key)) throw new Error('INVALID_MONITOR_DETAILS');
    if (typeof value === 'string') {
      if (value.length > 500) throw new Error('INVALID_MONITOR_DETAILS');
    } else if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new Error('INVALID_MONITOR_DETAILS');
    } else if (typeof value !== 'boolean') throw new Error('INVALID_MONITOR_DETAILS');
    copy[key] = value;
  }
  if (JSON.stringify(copy).length > 2000) throw new Error('INVALID_MONITOR_DETAILS');
  return copy;
}

/** Mutable state of one run; frozen in practice once the run has stopped. */
type RunState = {
  id: string;
  label: string;
  run: number;
  routeKey?: string;
  session: MonitorSessionStatus;
  position: MonitorPosition;
  lastKnown: { x: number; z: number; level: number } | null;
  renderer: MonitorCharacter['renderer'];
  stopped: boolean;
  stoppedAt: number | null;
  scriptName: string;
  source: string;
  hash: string;
  choices: string[];
  step: string;
  events: MonitorEvent[];
  dropped: number;
  nextSequence: number;
  devGrantsEnabled: boolean;
  devGrantUsed: boolean;
  debug: MonitorDebug;
  eventScripts: MonitorEventScripts;
};
/** What a viewer has already received, so only changes are sent. */
type Listener = {
  blocked: boolean;
  resync: boolean;
  scripts: Map<string, string>;
  sequences: Map<string, number>;
};

const eventScriptStates = new Set(['unequipped', 'idle', 'queued', 'running']);
/** Copies an event scripts view so consumers cannot change host state. */
function copyEventScripts(value: MonitorEventScripts): MonitorEventScripts {
  return { slots: value.slots, items: value.items.map((item) => ({ ...item })) };
}
/** Validates and bounds a host-supplied eventScripts view. */
function checkEventScripts(value: MonitorEventScripts): MonitorEventScripts {
  const count = (input: unknown): input is number =>
    Number.isSafeInteger(input) && (input as number) >= 0 && (input as number) <= 1e12;
  if (
    !value ||
    !Number.isSafeInteger(value.slots) ||
    value.slots < 0 ||
    value.slots > 32 ||
    !Array.isArray(value.items) ||
    value.items.length > 32
  )
    throw new Error('INVALID_MONITOR_EVENT_SCRIPTS');
  const items = value.items.map((item) => {
    if (
      !item ||
      (item.priority !== 'normal' && item.priority !== 'emergency') ||
      typeof item.when !== 'string' ||
      typeof item.equipped !== 'boolean' ||
      !eventScriptStates.has(item.state) ||
      !count(item.fires) ||
      !count(item.suppressed) ||
      (item.lastFiredAt !== null && !count(item.lastFiredAt))
    )
      throw new Error('INVALID_MONITOR_EVENT_SCRIPTS');
    return {
      name: bounded(item.name, 200),
      label: bounded(item.label, 60),
      description: bounded(item.description, 300),
      priority: item.priority,
      when: bounded(item.when, 120),
      equipped: item.equipped,
      state: item.state,
      fires: item.fires,
      suppressed: item.suppressed,
      lastFiredAt: item.lastFiredAt,
    };
  });
  return { slots: value.slots, items };
}

/** Creates a read-only monitor whose host supervises each character's complete lifetime. */
export function createHeadlessMonitor(options: HeadlessMonitorOptions): HeadlessMonitor {
  if (!options || typeof options.now !== 'function') throw new Error('MONITOR_CLOCK_REQUIRED');
  const readClock = options.now;
  const active = new Map<string, RunState>();
  const finished = new Map<string, RunState>();
  const listeners = new Map<ServerResponse, Listener>();
  let version = 0;
  let runCounter = 0;
  let closed = false;

  /** Reads the injected clock, refusing values that are not epoch milliseconds. */
  function now(): number {
    const value = readClock();
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('INVALID_MONITOR_CLOCK');
    return value;
  }
  /** Copies one run into the detached form used by hosts and tests. */
  function read(state: RunState): MonitorCharacter {
    return {
      id: state.id,
      label: state.label,
      run: state.run,
      ...(state.routeKey ? { routeKey: state.routeKey } : {}),
      session: state.session,
      position: positionCopy(state.position),
      lastKnown: state.lastKnown ? { ...state.lastKnown } : null,
      renderer: state.renderer,
      stopped: state.stopped,
      stoppedAt: state.stoppedAt,
      droppedEvents: state.dropped,
      devGrantsEnabled: state.devGrantsEnabled,
      devGrantUsed: state.devGrantUsed,
      debug: { ...state.debug },
      script: {
        name: state.scriptName,
        hash: state.hash,
        source: state.source,
        step: state.step,
        choices: [...state.choices],
      },
      eventScripts: copyEventScripts(state.eventScripts),
      events: state.events.map((event) => ({ ...event, details: { ...event.details } })),
    };
  }
  /** Active runs first, then finished runs that are kept until replaced. */
  function runs(): RunState[] {
    return [...active.values(), ...finished.values()];
  }
  /** Returns detached copies so consumers cannot mutate host state. */
  function snapshot(): MonitorSnapshot {
    return {
      version,
      characters: runs().map(read),
    };
  }
  /** Appends one event, dropping the oldest beyond the retention limit. */
  function append(state: RunState, input: MonitorEventInput): void {
    if (!eventTypes.has(input.type)) throw new Error('INVALID_MONITOR_EVENT_TYPE');
    const source = input.source ?? 'bot';
    if (!sources.has(source)) throw new Error('INVALID_MONITOR_EVENT_SOURCE');
    const level = input.level ?? 'info';
    if (!levels.has(level)) throw new Error('INVALID_MONITOR_EVENT_LEVEL');
    const name = bounded(input.name, 500);
    const details = detailsCopy(input.details);
    const event: MonitorEvent = {
      sequence: state.nextSequence++,
      time: now(),
      type: input.type,
      source,
      name,
      details,
      level,
    };
    state.events.push(event);
    if (state.events.length > maximumEvents) {
      state.events.splice(0, state.events.length - maximumEvents);
      state.dropped = state.nextSequence - 1 - state.events.length;
    }
  }
  /** Writes one wire message, returning false when the socket asks the writer to wait. */
  function write(response: ServerResponse, message: unknown): boolean {
    return response.write(`data: ${JSON.stringify(message)}\n\n`);
  }
  /** Sends one viewer only what it has not yet received, or everything after a stall. */
  function sendTo(response: ServerResponse): void {
    const listener = listeners.get(response);
    if (!listener) return;
    if (response.destroyed) {
      listeners.delete(response);
      return;
    }
    if (listener.blocked) {
      listener.resync = true;
      return;
    }
    if (listener.resync) {
      listener.scripts.clear();
      listener.sequences.clear();
      listener.resync = false;
    }
    const all = runs();
    const characters = all.map((state) => {
      const key = `${state.id}#${state.run}`;
      const script: Record<string, unknown> = {
        name: state.scriptName,
        hash: state.hash,
        step: state.step,
        choices: state.choices,
      };
      if (listener.scripts.get(key) !== state.hash) {
        script.source = state.source;
        listener.scripts.set(key, state.hash);
      }
      return {
        id: state.id,
        label: state.label,
        run: state.run,
        ...(state.routeKey ? { routeKey: state.routeKey } : {}),
        session: state.session,
        position: positionCopy(state.position),
        lastKnown: state.lastKnown,
        renderer: state.renderer,
        stopped: state.stopped,
        stoppedAt: state.stoppedAt,
        droppedEvents: state.dropped,
        devGrantsEnabled: state.devGrantsEnabled,
        devGrantUsed: state.devGrantUsed,
        debug: state.debug,
        script,
        eventScripts: state.eventScripts,
      };
    });
    let ok = write(response, {
      type: 'state',
      version,
      viewerCount: listeners.size,
      characters,
    });
    const present = new Set(all.map((state) => `${state.id}#${state.run}`));
    for (const key of [...listener.scripts.keys()])
      if (!present.has(key)) {
        listener.scripts.delete(key);
        listener.sequences.delete(key);
      }
    for (const state of all) {
      const key = `${state.id}#${state.run}`;
      const seen = listener.sequences.get(key) ?? 0;
      const fresh = state.events.filter((event) => event.sequence > seen);
      if (fresh.length === 0) continue;
      listener.sequences.set(key, fresh.at(-1)?.sequence ?? seen);
      ok =
        write(response, {
          type: 'events',
          id: state.id,
          run: state.run,
          droppedEvents: state.dropped,
          events: fresh,
        }) && ok;
    }
    listener.blocked = !ok;
  }
  /** Publishes the latest changes to all viewers. */
  function publish(): void {
    if (closed) return;
    version++;
    for (const response of [...listeners.keys()]) sendTo(response);
  }
  /** Serves static assets and a read-only stream, never a character action endpoint. */
  function handle(request: IncomingMessage, response: ServerResponse): void {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; object-src 'none'; frame-ancestors 'none'",
    );
    if (closed) {
      response.writeHead(503);
      response.end('Monitor closed');
      return;
    }
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' });
      response.end();
      return;
    }
    if (request.url === '/events') {
      if (listeners.size >= 16) {
        response.writeHead(503);
        response.end('Viewer limit');
        return;
      }
      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        Connection: 'keep-alive',
      });
      listeners.set(response, {
        blocked: false,
        resync: false,
        scripts: new Map(),
        sequences: new Map(),
      });
      const removeViewer = () => {
        if (listeners.delete(response)) publish();
      };
      response.once('close', removeViewer);
      response.once('error', removeViewer);
      response.on('drain', () => {
        const listener = listeners.get(response);
        if (!listener) return;
        listener.blocked = false;
        sendTo(response);
      });
      publish();
      return;
    }
    const icon = icons.get(request.url ?? '');
    const asset: readonly [Buffer, string] | null = icon
      ? [icon, 'image/svg+xml']
      : request.url === '/'
        ? [html, 'text/html; charset=utf-8']
        : request.url === '/prism.js'
          ? [prism, 'text/javascript; charset=utf-8']
          : request.url === '/monitor.js'
            ? [javascript, 'text/javascript; charset=utf-8']
            : request.url === '/monitor.css'
              ? [css, 'text/css; charset=utf-8']
              : null;
    if (!asset) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, { 'Content-Type': asset[1] });
    response.end(asset[0]);
  }
  /** Registers one character for precisely the duration of its host-owned task. */
  async function runCharacter<T>(
    character: Readonly<{
      id: string;
      label: string;
      routeKey?: string;
      script: Readonly<{ name: string; source: string }>;
      scriptChoices?: readonly string[];
      devGrantsEnabled?: boolean;
      debugEnabled?: boolean;
    }>,
    run: (publisher: CharacterPublisher) => Promise<T>,
  ): Promise<T> {
    if (closed) throw new Error('MONITOR_CLOSED');
    const id = bounded(character.id, 100);
    const label = bounded(character.label, 100);
    const name = bounded(character.script.name, 200);
    const source = bounded(character.script.source, 65536);
    const choices = (character.scriptChoices ?? []).map((choice) => bounded(choice, 200));
    if (
      character.routeKey !== undefined &&
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
        character.routeKey,
      )
    )
      throw new Error('INVALID_MONITOR_ROUTE');
    if (choices.length > 32) throw new Error('INVALID_MONITOR_TEXT');
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('INVALID_MONITOR_ID');
    if (active.has(id)) throw new Error('MONITOR_CHARACTER_EXISTS');
    if (active.size >= 8) throw new Error('MONITOR_CHARACTER_LIMIT');
    finished.delete(id);
    const state: RunState = {
      id,
      label,
      run: ++runCounter,
      ...(character.routeKey ? { routeKey: character.routeKey } : {}),
      session: 'waiting',
      position: { status: 'unknown' },
      lastKnown: null,
      renderer: 'loading',
      stopped: false,
      stoppedAt: null,
      scriptName: name,
      source,
      hash: createHash('sha256').update(source).digest('hex').slice(0, 16),
      choices,
      step: 'Waiting for the host',
      events: [],
      dropped: 0,
      nextSequence: 1,
      devGrantsEnabled: character.devGrantsEnabled === true,
      devGrantUsed: false,
      eventScripts: { slots: 0, items: [] },
      debug: {
        enabled: character.debugEnabled === true,
        status: character.debugEnabled ? 'idle' : 'off',
        line: null,
        variables: '',
      },
    };
    active.set(id, state);
    let running = true;
    /** Rejects late writes after the task that owns this character has settled. */
    function requireActive(): void {
      if (!running || closed) throw new Error('MONITOR_CHARACTER_STOPPED');
    }
    const publisher: CharacterPublisher = Object.freeze({
      markDevGrant() {
        requireActive();
        state.devGrantUsed = true;
        publish();
      },
      setSession(status: MonitorSessionStatus) {
        requireActive();
        if (!statuses.has(status)) throw new Error('INVALID_MONITOR_SESSION');
        state.session = status;
        if (status === 'closed' || status === 'error') {
          if (state.position.status === 'known') state.position = { status: 'stale' };
          state.renderer = 'unavailable';
        }
        publish();
      },
      setPosition(value: MonitorPosition) {
        requireActive();
        const checked = positionCopy(value);
        if ((state.session === 'closed' || state.session === 'error') && checked.status === 'known')
          throw new Error('MONITOR_SESSION_NOT_ACTIVE');
        state.position = checked;
        if (checked.status === 'known') state.lastKnown = { ...checked.tile };
        publish();
      },
      setViewerAvailable() {
        requireActive();
        if (state.session === 'closed' || state.session === 'error')
          throw new Error('MONITOR_SESSION_NOT_ACTIVE');
        state.renderer = 'available';
        publish();
      },
      setRendererUnavailable() {
        requireActive();
        state.renderer = 'unavailable';
        publish();
      },
      setStep(value: string) {
        requireActive();
        state.step = bounded(value, 500);
        append(state, {
          type: 'script',
          source: 'script',
          name: 'step',
          details: { text: state.step },
        });
        publish();
      },
      setScript(value: Readonly<{ name: string; source: string }> | null) {
        requireActive();
        state.scriptName = value ? bounded(value.name, 200) : '';
        state.source = value ? bounded(value.source, 65536) : '';
        state.hash = createHash('sha256').update(state.source).digest('hex').slice(0, 16);
        state.debug = {
          enabled: state.debug.enabled,
          status: state.debug.enabled ? 'idle' : 'off',
          line: null,
          variables: '',
        };
        publish();
      },
      setEventScripts(value: MonitorEventScripts) {
        requireActive();
        state.eventScripts = checkEventScripts(value);
        publish();
      },
      setDebug(value) {
        requireActive();
        if (
          !state.debug.enabled ||
          !state.scriptName ||
          (value.status !== 'active' && value.status !== 'unavailable') ||
          (value.line !== null &&
            (!Number.isSafeInteger(value.line) ||
              value.line < 1 ||
              value.line > state.source.split('\n').length)) ||
          typeof value.variables !== 'string' ||
          value.variables.length > 2000 ||
          (value.status === 'unavailable' && (value.line !== null || value.variables !== ''))
        )
          throw new Error('INVALID_MONITOR_DEBUG');
        state.debug = { enabled: true, ...value };
        publish();
      },
      event(input: MonitorEventInput) {
        requireActive();
        append(state, input);
        publish();
      },
      record(value: string, level: MonitorEventLevel = 'info') {
        requireActive();
        append(state, { type: 'script', source: 'script', name: value, level });
        publish();
      },
    });
    publish();
    try {
      return await run(publisher);
    } finally {
      running = false;
      active.delete(id);
      if (state.session !== 'closed' && state.session !== 'error') {
        state.session = 'closed';
        if (state.position.status === 'known') state.position = { status: 'stale' };
      }
      state.renderer = 'unavailable';
      state.stopped = true;
      state.stoppedAt = closed ? null : now();
      if (!closed) {
        append(state, { type: 'session', name: 'run-ended' });
        finished.set(id, state);
        for (const oldest of finished.keys()) {
          if (finished.size <= maximumStopped) break;
          finished.delete(oldest);
        }
      }
      publish();
    }
  }
  return Object.freeze({
    handle,
    snapshot,
    runCharacter,
    close() {
      closed = true;
      active.clear();
      finished.clear();
      for (const listener of listeners.keys()) listener.end();
      listeners.clear();
    },
  });
}
