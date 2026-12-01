import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createChromiumOutputObserver } from './chromium-output.mjs';
import { VIEW_REFRESH_INTERVAL_MS } from '../../packages/headless-monitor/src/frame-rate.ts';

/** Starts a disposable local Chromium tab and emits only screenshots from its canvas. */
export async function startChromiumRenderer({
  url,
  onFrame,
  onUnavailable,
  executable = 'chromium',
  readPortFile = readFile,
  spawnProcess = spawn,
}) {
  const profile = await mkdtemp(join(tmpdir(), 'runehive-renderer-'));
  let child;
  let socket;
  let timer;
  let stopped = false;
  let unavailable = false;
  let busy = false;
  const pending = new Map();
  let nextId = 0;
  let started = false;
  const output = createChromiumOutputObserver();
  /** Reports renderer failure once without terminating the game session. */
  function reportUnavailable(reason) {
    if (!stopped && !unavailable) {
      unavailable = true;
      onUnavailable(reason);
    }
  }
  /** Closes the browser, rejects pending CDP requests and removes temporary renderer data. */
  async function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    socket?.close();
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('RENDERER_CLOSED'));
    }
    pending.clear();
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGTERM');
      await Promise.race([exited, delay(2000)]);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await Promise.race([exited, delay(2000)]);
      }
    }
    await rm(profile, { recursive: true, force: true });
  }
  try {
    child = spawnProcess(
      executable,
      [
        '--headless',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--disable-background-networking',
        '--no-proxy-server',
        '--disable-extensions',
        '--no-first-run',
        '--incognito',
        '--remote-debugging-address=127.0.0.1',
        '--remote-debugging-port=0',
        `--user-data-dir=${profile}`,
        '--window-size=765,503',
        url,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    child.stderr.on('data', (chunk) => output.push(chunk));
    let spawnError = '';
    child.once('error', (error) => {
      spawnError =
        error.code === 'ENOENT'
          ? 'CHROMIUM_NOT_FOUND'
          : error.code === 'EACCES'
            ? 'CHROMIUM_NOT_EXECUTABLE'
            : 'CHROMIUM_START_FAILED';
      reportUnavailable(spawnError);
    });
    child.once('exit', () => {
      if (started) reportUnavailable('CHROMIUM_EXITED');
    });
    let port;
    for (let attempt = 0; attempt < 150; attempt++) {
      if (spawnError) throw new Error(spawnError);
      if (child.exitCode !== null || child.signalCode !== null)
        throw new Error(output.failure() ?? 'CHROMIUM_EXITED');
      port = output.port();
      if (port === null) {
        try {
          port = Number(
            (await readPortFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0],
          );
        } catch {
          /* Browser has not published its local port yet. */
        }
      }
      if (Number.isInteger(port) && port > 0 && port <= 65535) break;
      await delay(100);
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw new Error(output.failure() ?? 'CHROMIUM_START_TIMEOUT');
    let target;
    for (let attempt = 0; attempt < 100; attempt++) {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(1000),
      });
      const targets = await response.json();
      if (Array.isArray(targets))
        target = targets.find(
          (item) => item.type === 'page' && typeof item.webSocketDebuggerUrl === 'string',
        );
      if (target) break;
      await delay(100);
    }
    if (!target) throw new Error('CHROMIUM_PAGE_UNAVAILABLE');
    const debuggerUrl = new URL(target.webSocketDebuggerUrl);
    if (
      debuggerUrl.protocol !== 'ws:' ||
      debuggerUrl.hostname !== '127.0.0.1' ||
      Number(debuggerUrl.port) !== port
    )
      throw new Error('INVALID_DEBUGGER_URL');
    socket = new WebSocket(debuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('CHROMIUM_DEBUGGER_UNAVAILABLE')), {
        once: true,
      });
    });
    socket.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        reportUnavailable('CHROMIUM_DEBUGGER_INVALID_RESPONSE');
        return;
      }
      if (!Number.isSafeInteger(message.id)) return;
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error('CHROMIUM_COMMAND_FAILED'));
      else entry.resolve(message.result);
    });
    socket.addEventListener('close', () => reportUnavailable('CHROMIUM_DEBUGGER_CLOSED'));
    socket.addEventListener('error', () => reportUnavailable('CHROMIUM_DEBUGGER_UNAVAILABLE'));
    /** Sends a bounded local Chrome DevTools command. */
    function command(method, params = {}) {
      if (stopped || socket.readyState !== WebSocket.OPEN)
        return Promise.reject(new Error('CHROMIUM_DEBUGGER_CLOSED'));
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          pending.delete(id);
          reject(new Error('CHROMIUM_COMMAND_TIMEOUT'));
        }, 5000);
        pending.set(id, { resolve, reject, timer: timeout });
        try {
          socket.send(JSON.stringify({ id, method, params }));
        } catch {
          clearTimeout(timeout);
          pending.delete(id);
          reject(new Error('CHROMIUM_COMMAND_FAILED'));
        }
      });
    }
    await command('Emulation.setDeviceMetricsOverride', {
      width: 765,
      height: 503,
      deviceScaleFactor: 1,
      mobile: false,
    });
    let loadingAttempts = 0;
    let connectedCaptures = 0;
    let welcomeDismissed = false;
    /** Closes the graphical client's local last-login window once; the mirror discards the client's writes. */
    async function dismissWelcome() {
      welcomeDismissed = true;
      for (const [type, extra] of [
        ['mouseMoved', {}],
        ['mousePressed', { button: 'left', clickCount: 1 }],
        ['mouseReleased', { button: 'left', clickCount: 1 }],
      ])
        await command('Input.dispatchMouseEvent', { type, x: 459, y: 95, ...extra });
    }
    /** Captures only after the graphical client has completed its synthetic login. */
    async function capture() {
      if (stopped || unavailable || busy) return;
      busy = true;
      try {
        const result = await command('Runtime.evaluate', {
          expression: 'globalThis.__runehiveMirrorState',
          returnByValue: true,
        });
        const state = result?.result?.value;
        if (state === 'unavailable') {
          reportUnavailable('RENDERER_CLIENT_FAILED');
          return;
        }
        if (state !== 'connected') {
          if (++loadingAttempts > 120) reportUnavailable('RENDERER_CLIENT_TIMEOUT');
          return;
        }
        loadingAttempts = 0;
        if (!welcomeDismissed && ++connectedCaptures > 3) await dismissWelcome();
        const screenshot = await command('Page.captureScreenshot', {
          format: 'png',
          clip: { x: 0, y: 0, width: 765, height: 503, scale: 1 },
        });
        if (typeof screenshot?.data !== 'string' || screenshot.data.length > 6 * 1024 * 1024)
          throw new Error('INVALID_SCREENSHOT');
        onFrame(Buffer.from(screenshot.data, 'base64'));
      } catch {
        reportUnavailable('CHROMIUM_CAPTURE_FAILED');
      } finally {
        busy = false;
      }
    }
    started = true;
    timer = setInterval(() => {
      void capture();
    }, VIEW_REFRESH_INTERVAL_MS);
    void capture();
    return Object.freeze({ stop });
  } catch (error) {
    await stop();
    throw error;
  }
}
