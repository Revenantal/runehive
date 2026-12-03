import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createBotManager } from './bot-manager.mjs';
import { createRecoveryStore } from './recovery-store.mjs';
import { startControlServer } from './control-server.mjs';
import { scriptNames } from '../headless-client/script-catalogue.mjs';
import { eventScriptNames } from '../headless-client/event-script-catalogue.mjs';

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
  manager: suppliedManager,
  createManager = createBotManager,
  monitorEnabled = false,
  debugEnabled = false,
  devGrants = false,
  devCredentials,
  gameHost = '127.0.0.1',
  monitorBind = '127.0.0.1',
  monitorPort = 4310,
  onClosed,
}) {
  if (debugEnabled && !monitorEnabled) throw new Error('DEBUG_REQUIRES_MONITOR');
  if (devGrants && (!monitorEnabled || !devCredentials))
    throw new Error('DEV_GRANTS_REQUIRE_MONITOR');
  let monitor;
  let monitorUnavailable = false;
  let source;
  const eventScriptSources = {};
  let manager = suppliedManager;
  const runs = new Map();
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
    recoveryStore: recoveryDirectory ? createRecoveryStore(recoveryDirectory) : null,
    devCredentials: devGrants ? devCredentials : null,
  });
  let shutdown;
  let closePromise;
  /** Stops all bots once, retaining their actual or unknown logout outcomes. */
  function stopBots() {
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
  async function startBot(request) {
    if (!monitor) return manager.start(request, { monitor: false, debug: false });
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
      return manager.start(request, { monitor: false, debug: false });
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
      return manager.start(request, { run, monitor: true, debug: debugEnabled });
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
          if (request.command === 'bot-start' || request.command === 'bot-recover')
            return { ok: true, bot: await startBot(request) };
          if (request.command === 'bot-stop')
            return { ok: true, bot: await manager.stop(request.name) };
          if (request.command === 'bot-acknowledge')
            return { ok: true, bot: manager.acknowledge(request.name) };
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
