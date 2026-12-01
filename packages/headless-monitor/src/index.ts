import { readFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { VIEW_REFRESH_INTERVAL_MS } from './frame-rate.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';

/** Session state supplied by the trusted character host. */
export type MonitorSessionStatus = 'waiting' | 'connecting' | 'active' | 'closed' | 'error';
/** A position observation without credentials or transport access. */
export type MonitorPosition =
  | Readonly<{ status: 'unknown' | 'stale' }>
  | Readonly<{ status: 'known'; tile: Readonly<{ x: number; z: number; level: number }> }>;
/** Explicit host-provided event severity; never inferred from event text. */
export type MonitorEventLevel = 'info' | 'success' | 'warning' | 'error';
/** A bounded, sanitized timeline entry supplied by the host. */
export type MonitorEvent = Readonly<{ sequence: number; text: string; level: MonitorEventLevel }>;
/** A single supervised character's read-only state. */
export type MonitorCharacter = Readonly<{
  id: string;
  label: string;
  session: MonitorSessionStatus;
  position: MonitorPosition;
  lastKnown: Readonly<{ x: number; z: number; level: number }> | null;
  renderer: 'loading' | 'available' | 'unavailable';
  script: Readonly<{ name: string; source: string; step: string }>;
  events: readonly MonitorEvent[];
}>;
/** The current supervised characters sent to each viewer. */
export type MonitorSnapshot = Readonly<{
  version: number;
  refreshIntervalMs: number;
  characters: readonly MonitorCharacter[];
}>;
/** Host-only publisher scoped to a running character. */
export type CharacterPublisher = Readonly<{
  setSession: (status: MonitorSessionStatus) => void;
  setPosition: (position: MonitorPosition) => void;
  setFrame: (png: Uint8Array) => void;
  setRendererUnavailable: () => void;
  setStep: (step: string) => void;
  record: (text: string, level?: MonitorEventLevel) => void;
}>;
/** The supervisor owns character lifecycles and a read-only HTTP handler. */
export type HeadlessMonitor = Readonly<{
  handle: (request: IncomingMessage, response: ServerResponse) => void;
  snapshot: () => MonitorSnapshot;
  runCharacter: <T>(
    character: Readonly<{
      id: string;
      label: string;
      script: Readonly<{ name: string; source: string }>;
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

/** Creates a read-only monitor whose host supervises each character's complete lifetime. */
export function createHeadlessMonitor(): HeadlessMonitor {
  const characters = new Map<string, () => MonitorCharacter>();
  const frames = new Map<string, Buffer>();
  const listeners = new Map<ServerResponse, { blocked: boolean; pending: string | null }>();
  let version = 0;
  let closed = false;

  /** Returns detached copies so consumers cannot mutate host state. */
  function snapshot(): MonitorSnapshot {
    return {
      version,
      refreshIntervalMs: VIEW_REFRESH_INTERVAL_MS,
      characters: [...characters.values()].map((read) => read()),
    };
  }
  /** Writes one snapshot and coalesces newer snapshots while a viewer is backpressured. */
  function send(listener: ServerResponse, data: string): void {
    const state = listeners.get(listener);
    if (!state) return;
    if (listener.destroyed) {
      listeners.delete(listener);
      return;
    }
    if (state.blocked) {
      state.pending = data;
      return;
    }
    state.blocked = !listener.write(data);
  }
  /** Publishes the latest complete supervisor state to all viewers. */
  function publish(): void {
    if (closed) return;
    version++;
    const data = `data: ${JSON.stringify(snapshot())}\n\n`;
    for (const listener of listeners.keys()) send(listener, data);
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
      listeners.set(response, { blocked: false, pending: null });
      response.once('close', () => listeners.delete(response));
      response.once('error', () => listeners.delete(response));
      response.on('drain', () => {
        const state = listeners.get(response);
        if (!state) return;
        state.blocked = false;
        const pending = state.pending;
        state.pending = null;
        if (pending !== null) send(response, pending);
      });
      send(response, `data: ${JSON.stringify(snapshot())}\n\n`);
      return;
    }
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname === '/frame') {
      const id = url.searchParams.get('id');
      const frame = id === null ? undefined : frames.get(id);
      if (!frame) {
        response.writeHead(404);
        response.end();
        return;
      }
      response.writeHead(200, { 'Content-Type': 'image/png' });
      response.end(frame);
      return;
    }
    const asset: readonly [Buffer, string] | null =
      request.url === '/'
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
      script: Readonly<{ name: string; source: string }>;
    }>,
    run: (publisher: CharacterPublisher) => Promise<T>,
  ): Promise<T> {
    if (closed) throw new Error('MONITOR_CLOSED');
    const id = bounded(character.id, 100);
    const label = bounded(character.label, 100);
    const name = bounded(character.script.name, 200);
    const source = bounded(character.script.source, 65536);
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('INVALID_MONITOR_ID');
    if (characters.has(id)) throw new Error('MONITOR_CHARACTER_EXISTS');
    if (characters.size >= 8) throw new Error('MONITOR_CHARACTER_LIMIT');
    let active = true;
    let session: MonitorSessionStatus = 'waiting';
    let position: MonitorPosition = { status: 'unknown' };
    let lastKnown: { x: number; z: number; level: number } | null = null;
    let step = 'Waiting for the host';
    let events: MonitorEvent[] = [];
    let renderer: MonitorCharacter['renderer'] = 'loading';
    /** Rejects late writes after the task that owns this character has settled. */
    function requireActive(): void {
      if (!active || closed) throw new Error('MONITOR_CHARACTER_STOPPED');
    }
    characters.set(id, () => ({
      id,
      label,
      session,
      position: positionCopy(position),
      lastKnown: lastKnown ? { ...lastKnown } : null,
      renderer,
      script: { name, source, step },
      events: events.map((event) => ({ ...event })),
    }));
    const publisher: CharacterPublisher = Object.freeze({
      setSession(status: MonitorSessionStatus) {
        requireActive();
        if (!statuses.has(status)) throw new Error('INVALID_MONITOR_SESSION');
        session = status;
        if (status === 'closed' || status === 'error') {
          if (position.status === 'known') position = { status: 'stale' };
          renderer = 'unavailable';
          frames.delete(id);
        }
        publish();
      },
      setPosition(value: MonitorPosition) {
        requireActive();
        const checked = positionCopy(value);
        if ((session === 'closed' || session === 'error') && checked.status === 'known')
          throw new Error('MONITOR_SESSION_NOT_ACTIVE');
        position = checked;
        if (position.status === 'known') lastKnown = { ...position.tile };
        publish();
      },
      setFrame(png: Uint8Array) {
        requireActive();
        if (session === 'closed' || session === 'error')
          throw new Error('MONITOR_SESSION_NOT_ACTIVE');
        const signature = [137, 80, 78, 71, 13, 10, 26, 10];
        if (
          !(png instanceof Uint8Array) ||
          png.length < 45 ||
          png.length > 4 * 1024 * 1024 ||
          signature.some((byte, index) => png[index] !== byte)
        )
          throw new Error('INVALID_MONITOR_FRAME');
        const image = Buffer.from(png);
        if (
          image.readUInt32BE(8) !== 13 ||
          image.toString('ascii', 12, 16) !== 'IHDR' ||
          image.readUInt32BE(16) !== 765 ||
          image.readUInt32BE(20) !== 503 ||
          image.readUInt32BE(image.length - 12) !== 0 ||
          image.toString('ascii', image.length - 8, image.length - 4) !== 'IEND'
        )
          throw new Error('INVALID_MONITOR_FRAME');
        frames.set(id, image);
        if (renderer !== 'available') {
          renderer = 'available';
          publish();
        }
      },
      setRendererUnavailable() {
        requireActive();
        frames.delete(id);
        renderer = 'unavailable';
        publish();
      },
      setStep(value: string) {
        requireActive();
        step = bounded(value, 500);
        publish();
      },
      record(value: string, level: MonitorEventLevel = 'info') {
        requireActive();
        const text = bounded(value, 500);
        if (level !== 'info' && level !== 'success' && level !== 'warning' && level !== 'error')
          throw new Error('INVALID_MONITOR_EVENT_LEVEL');
        events = [...events, { sequence: version + 1, text, level }].slice(-100);
        publish();
      },
    });
    publish();
    try {
      return await run(publisher);
    } finally {
      active = false;
      characters.delete(id);
      frames.delete(id);
      publish();
    }
  }
  return Object.freeze({
    handle,
    snapshot,
    runCharacter,
    close() {
      closed = true;
      frames.clear();
      for (const listener of listeners.keys()) listener.end();
      listeners.clear();
    },
  });
}
