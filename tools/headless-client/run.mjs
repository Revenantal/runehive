import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { createHostTransport, openHostSession } from '../../packages/headless-client/src/index.ts';
import { run } from './observe-position.mjs';
import { withOptionalMonitor } from './optional-monitor.mjs';

/** Runs one trusted script against one formal host-owned ordinary-player session. */
export async function runFormalClient({
  monitorEnabled = false,
  env = process.env,
  services = {},
} = {}) {
  const fetcher = services.fetcher ?? fetch;
  const connect = services.connect ?? net.createConnection;
  const makeTransport = services.makeTransport ?? createHostTransport;
  const openSession = services.openSession ?? openHostSession;
  const runScript = services.runScript ?? run;
  const suppliedAccount = env.RUNEHIVE_EXPERIMENT_ACCOUNT;
  const suppliedPassword = env.RUNEHIVE_EXPERIMENT_PASSWORD;
  if (!suppliedAccount && suppliedPassword) throw new Error('RUNEHIVE_EXPERIMENT_ACCOUNT_REQUIRED');
  const account = suppliedAccount || `m${randomBytes(5).toString('hex')}`;
  const password =
    suppliedPassword || (suppliedAccount ? account : randomBytes(10).toString('hex'));
  const gameHost = env.RUNEHIVE_EXPERIMENT_HOST || '127.0.0.1';
  if (!/^[A-Za-z0-9.:-]{1,253}$/.test(gameHost)) throw new Error('INVALID_GAME_HOST');
  const stop = new AbortController();
  const onStop = () => stop.abort();
  process.once('SIGINT', onStop);
  process.once('SIGTERM', onStop);
  try {
    return await withOptionalMonitor({
      enabled: monitorEnabled,
      async start() {
        const bind = env.RUNEHIVE_MONITOR_BIND || '127.0.0.1';
        const rawPort = env.RUNEHIVE_MONITOR_PORT || '4310';
        const port = Number(rawPort);
        if (!/^\d{1,5}$/.test(rawPort) || !Number.isInteger(port) || port < 1 || port > 65535)
          throw new Error('INVALID_MONITOR_PORT');
        const startAttachment =
          services.startAttachment ??
          (await import('../headless-monitor/formal-attachment.mjs')).startFormalAttachment;
        return startAttachment({
          sourceUrl: new URL('./observe-position.mjs', import.meta.url),
          gameHost,
          bind,
          port,
        });
      },
      onError: (phase) =>
        console.error(`Character Monitor ${phase} failed; bot lifecycle is independent.`),
      async run(monitor) {
        let session;
        let transport;
        let keepalive;
        let running = true;
        /** Isolates optional observer failures from the bot session. */
        function notify(method, ...args) {
          try {
            monitor?.[method](...args);
          } catch {
            console.error('Character Monitor update failed; bot continues.');
          }
        }
        try {
          const cacheHost = net.isIP(gameHost) === 6 ? `[${gameHost}]` : gameHost;
          const response = await fetcher(`http://${cacheHost}:8888/crc`, {
            signal: AbortSignal.any([stop.signal, AbortSignal.timeout(10000)]),
          });
          if (!response.ok) throw new Error('CACHE_UNAVAILABLE');
          const checksums = new Uint8Array(await response.arrayBuffer());
          const clientSeed = randomBytes(8);
          const baseTransport = makeTransport(connect({ host: gameHost, port: 43594 }));
          transport = baseTransport;
          if (monitor) {
            try {
              transport = monitor.wrapTransport(baseTransport, clientSeed);
            } catch {
              console.error('Character Monitor replay unavailable; bot continues.');
            }
          }
          const result = await openSession(
            transport,
            {
              account,
              password,
              deviceId: randomBytes(4).readUInt32BE() & 0x7fffffff,
              checksums,
              clientSeed,
            },
            AbortSignal.any([stop.signal, AbortSignal.timeout(15000)]),
          );
          if (result.status !== 'accepted') throw new Error('LOGIN_NOT_ACCEPTED');
          session = result.session;
          console.log('Ordinary-player session accepted.');
          notify('connected');
          keepalive = setInterval(() => {
            void session.keepAlive(AbortSignal.timeout(2000)).catch(() => {
              if (!running) return;
              notify('record', 'Keepalive failed; session closed', 'error');
              session.close();
              stop.abort();
            });
          }, 1000);
          const reporter = Object.freeze({
            setPosition: (position) => notify('setPosition', position),
            setStep: (step) => notify('setStep', step),
            record: (text) => {
              console.log(text);
              notify('record', text);
            },
          });
          await runScript(session.player, reporter, stop.signal);
          clearInterval(keepalive);
          const logout = await session.requestLogout(AbortSignal.timeout(5000));
          notify('record', `Logout outcome: ${logout.status}`);
          notify('setSession', 'closed');
          console.log(`Logout outcome: ${logout.status}`);
        } catch (error) {
          notify('setSession', 'error');
          notify('setStep', 'Session unavailable; no gameplay retry was attempted');
          notify('record', 'Bot session stopped with an error', 'error');
          throw error;
        } finally {
          running = false;
          clearInterval(keepalive);
          session?.close();
          transport?.close();
        }
      },
    });
  } finally {
    process.removeListener('SIGINT', onStop);
    process.removeListener('SIGTERM', onStop);
  }
}
