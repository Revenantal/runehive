import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createBotManager } from './bot-manager.mjs';
import { createRecoveryStore } from './recovery-store.mjs';
import { createAutomaticRecovery } from './automatic-recovery.mjs';
import { startControlServer } from './control-server.mjs';
import { scriptNames } from '../headless-client/script-catalogue.mjs';
import { eventScriptNames } from '../headless-client/event-script-catalogue.mjs';
import { createDevGrantSession } from '../headless-client/staff-grant-session.mjs';

const safeErrors = new Set([
  'UNSUPPORTED_ACCOUNT_NAME',
  'SERVICE_STOPPING',
  'BOT_ALREADY_ACTIVE',
  'RECOVERY_REQUIRED',
  'RECOVERY_NOT_FOUND',
  'RECOVERY_MONITOR_REQUIRED',
  'RECOVERY_CHANGED',
  'BOT_LIMIT_REACHED',
  'LOGIN_RATE_LIMITED',
  'BOT_NOT_FOUND',
  'MONITOR_CHARACTER_EXISTS',
]);

/** Hosts independent workers behind private control and an optional shared monitor. */
export async function startBotServiceHost({
  stateDirectory,
  recoveryDirectory,
  automaticRecoveryOptions = {},
  manager: suppliedManager,
  createManager = createBotManager,
  monitorEnabled = false,
  debugEnabled = false,
  devGrants = false,
  devCredentials,
  devGrantExpectedItems = {},
  grantFetcher = fetch,
  createGrantSession = createDevGrantSession,
  gameHost = '127.0.0.1',
  monitorBind = '127.0.0.1',
  monitorPort = 4310,
  onClosed,
}) {
  if (debugEnabled && !monitorEnabled) throw new Error('DEBUG_REQUIRES_MONITOR');
  if (devGrants && (!monitorEnabled || !devCredentials))
    throw new Error('DEV_GRANTS_REQUIRE_MONITOR');
  if (
    !devGrantExpectedItems ||
    typeof devGrantExpectedItems !== 'object' ||
    Array.isArray(devGrantExpectedItems) ||
    Object.entries(devGrantExpectedItems).some(
      ([name, id]) =>
        !/^[a-z0-9_]{1,80}$/.test(name) || !Number.isSafeInteger(id) || id < 0 || id > 65534,
    )
  )
    throw new Error('INVALID_DEV_GRANT_EXPECTED_ITEMS');
  const expectedItems = new Map(Object.entries(devGrantExpectedItems));
  const grantShutdown = new AbortController();
  let grantSessionPromise;
  /** Creates at most one host-owned staff session and submits through its serialized queue. */
  async function grant(options) {
    if (grantShutdown.signal.aborted) return { status: 'unknown', stage: 'before-command' };
    grantSessionPromise ??= (async () => {
      const host = gameHost.includes(':') ? `[${gameHost}]` : gameHost;
      const response = await grantFetcher(`http://${host}:8888/crc`, {
        signal: AbortSignal.any([grantShutdown.signal, AbortSignal.timeout(10000)]),
      });
      if (!response.ok) throw new Error('CACHE_UNAVAILABLE');
      const checksums = new Uint8Array(await response.arrayBuffer());
      if (grantShutdown.signal.aborted) throw new Error('SERVICE_STOPPING');
      return createGrantSession({ host: gameHost, ...devCredentials, checksums });
    })().catch((error) => {
      grantSessionPromise = undefined;
      throw error;
    });
    try {
      const session = await grantSessionPromise;
      const result = await session.grant(options);
      const expectedItem = expectedItems.get(options.item);
      return result.status === 'submitted' && expectedItem !== undefined
        ? { ...result, expectedItem }
        : result;
    } catch {
      return { status: 'unknown', stage: 'before-command' };
    }
  }
  let monitor;
  let monitorUnavailable = false;
  let source;
  const eventScriptSources = {};
  let manager = suppliedManager;
  const runs = new Map();
  const automaticRecovery = createAutomaticRecovery({
    ...automaticRecoveryOptions,
    start: (request, allowed, onStarted) => startBot(request, allowed, onStarted),
  });
  /** Disables a failed monitor without stopping any ordinary-player worker. */
  function monitorFailed() {
    monitorUnavailable = true;
    const failed = monitor;
    monitor = undefined;
    for (const bot of manager?.list() ?? []) {
      if (runs.has(bot.run)) manager.stopMonitoring(bot.name, bot.run);
    }
    runs.clear();
    void failed?.close().catch(() => {});
  }
  if (monitorEnabled) {
    try {
      const { startSharedMonitor } = await import('../headless-monitor/shared-monitor.mjs');
      source = await readFile(
        new URL('../headless-client/scripts/general/idle.mjs', import.meta.url),
        'utf8',
      );
      for (const name of eventScriptNames)
        eventScriptSources[name] = await readFile(
          new URL(`../headless-client/event-scripts/${name}`, import.meta.url),
          'utf8',
        );
      monitor = await startSharedMonitor({
        gameHost,
        bind: monitorBind,
        port: monitorPort,
        debugEnabled,
        onFailure: monitorFailed,
      });
    } catch {
      monitorUnavailable = true;
      console.error('Character Monitor start failed; bot service remains available.');
    }
  }
  /** Applies only updates from the worker generation to which this attachment belongs. */
  function onMonitorMessage(record, message) {
    const attachment = runs.get(record.run);
    if (!attachment) return;
    if (message.type === 'worker-exit') {
      runs.delete(record.run);
      void attachment.detach().catch(() => {});
    } else if (message.type === 'monitor-unavailable') {
      attachment.unavailable();
    } else if (message.type === 'monitor-connected') {
      attachment.connected();
    } else if (message.type === 'monitor-update') {
      attachment.update(message.method, message.value);
    } else if (message.type === 'monitor-replay') {
      if (!attachment.receiveReplay(message.replay)) {
        attachment.unavailable();
        manager.stopMonitoring(record.name, record.run);
      }
    }
  }
  manager ??= createManager({
    onMonitorMessage,
    onWorkerExit: (bot, detail) => automaticRecovery.onExit(bot, detail),
    recoveryStore: recoveryDirectory ? createRecoveryStore(recoveryDirectory) : null,
    grant: devGrants ? grant : null,
    devAccount: devGrants ? devCredentials.account : null,
  });
  let shutdown;
  let closePromise;
  /** Stops all bots once, retaining their actual or unknown logout outcomes. */
  function stopBots() {
    automaticRecovery.close();
    grantShutdown.abort();
    void grantSessionPromise?.then((session) => session.close()).catch(() => {});
    shutdown ??= manager.stopAll();
    return shutdown;
  }
  /** Closes the endpoint and monitor after workers stop or time out. */
  function closeEndpoint() {
    closePromise ??= (async () => {
      await stopBots();
      await monitor?.close();
      await server.close();
      onClosed?.();
    })();
    return closePromise;
  }
  /** Creates the optional run attachment before allowing its worker to log in. */
  async function startBot(request, allowed = () => true, onStarted = () => {}) {
    /** Registers an ordinary run before its worker can emit exit. */
    function startWorker(options) {
      const bot = manager.start(request, options);
      if (request.command === 'bot-start')
        automaticRecovery.track(request.name, request.password, bot.run);
      onStarted(bot);
      return bot;
    }
    if (!monitor) {
      if (!allowed()) throw new Error('RECOVERY_CANCELLED');
      return startWorker({ monitor: false, debug: false });
    }
    const currentMonitor = monitor;
    const run = randomUUID();
    const key = request.name.toLowerCase().replaceAll('_', ' ');
    const id = `bot-${createHash('sha256').update(key).digest('hex').slice(0, 32)}`;
    const attachment = await currentMonitor.attach({
      id,
      run,
      label: request.name,
      script: { name: 'general/idle.mjs', source },
      scriptChoices: scriptNames,
      eventScriptChoices: eventScriptNames,
      eventScriptSources,
      devGrantsEnabled: devGrants && request.command !== 'bot-recover',
    });
    if (monitor !== currentMonitor) {
      await attachment.detach();
      if (!allowed()) throw new Error('RECOVERY_CANCELLED');
      return startWorker({ monitor: false, debug: false });
    }
    runs.set(run, attachment);
    if (request.command !== 'bot-recover') {
      attachment.setControl((packets) =>
        manager.monitorCommand(request.name, run, {
          type: 'human',
          packets: packets.map((packet) => ({
            opcode: packet.opcode,
            payload: [...packet.payload],
          })),
        }),
      );
      if (devGrants)
        attachment.setGrantControl((item, count) =>
          manager.monitorCommand(request.name, run, { type: 'grant', item, count }),
        );
      attachment.setEventScriptControl((action, name) =>
        manager.monitorCommand(request.name, run, { type: 'eventScript', action, name }),
      );
      attachment.setScriptControl((action, name) =>
        manager.monitorCommand(request.name, run, { type: 'script', action, name }),
      );
    }
    try {
      if (!allowed()) throw new Error('RECOVERY_CANCELLED');
      return startWorker({ run, monitor: true, debug: debugEnabled });
    } catch (error) {
      runs.delete(run);
      await attachment.detach();
      throw error;
    }
  }
  let server;
  try {
    server = await startControlServer({
      stateDirectory,
      async handleRequest(request) {
        try {
          if (request.command === 'status')
            return {
              ok: true,
              state: shutdown ? 'stopping' : 'running',
              monitor: monitor ? 'running' : monitorUnavailable ? 'unavailable' : 'off',
              ...(monitor ? { monitorUrl: monitor.url } : {}),
            };
          if (request.command === 'list') return { ok: true, bots: manager.list() };
          if (request.command === 'bot-start' || request.command === 'bot-recover') {
            if (request.command === 'bot-recover') automaticRecovery.cancel(request.name);
            const bot = await startBot(request);
            return { ok: true, bot };
          }
          if (request.command === 'bot-stop') {
            automaticRecovery.cancel(request.name);
            return { ok: true, bot: await manager.stop(request.name) };
          }
          if (request.command === 'bot-acknowledge') {
            automaticRecovery.cancel(request.name);
            return { ok: true, bot: manager.acknowledge(request.name) };
          }
          if (request.command === 'bot-evidence')
            return { ok: true, evidence: manager.recoveryEvidence(request.name) };
          if (request.command === 'service-stop') {
            const bots = await stopBots();
            const fallback = setTimeout(() => void closeEndpoint(), 1000);
            fallback.unref();
            return { ok: true, bots };
          }
          return { ok: false, error: 'INVALID_CONTROL_REQUEST' };
        } catch (error) {
          return {
            ok: false,
            error: safeErrors.has(error.message) ? error.message : 'CONTROL_REQUEST_FAILED',
          };
        }
      },
      onResponseFlushed(request) {
        if (request.command === 'service-stop') void closeEndpoint();
      },
    });
  } catch (error) {
    await monitor?.close();
    throw error;
  }
  return { socketPath: server.socketPath, close: closeEndpoint };
}
