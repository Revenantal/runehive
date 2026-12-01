import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { createHostTransport, openHostSession } from '../../packages/headless-client/src/index.ts';
import { withOptionalMonitor } from './optional-monitor.mjs';
import { evidenceEvent, monitorPlayer } from './monitor-player.mjs';
import { createInventoryLabels, loadClientDefinitions } from './inventory-labels.mjs';

/** Runs one trusted script against one formal host-owned ordinary-player session. */
export async function runFormalClient({
  monitorEnabled = false,
  walk = false,
  walkLoop = false,
  tree = false,
  env = process.env,
  services = {},
} = {}) {
  const fetcher = services.fetcher ?? fetch;
  const connect = services.connect ?? net.createConnection;
  const makeTransport = services.makeTransport ?? createHostTransport;
  const openSession = services.openSession ?? openHostSession;
  if ([walk, walkLoop, tree].filter(Boolean).length > 1) throw new Error('CONFLICTING_SCRIPTS');
  const scriptFile = tree
    ? 'interact-tree.mjs'
    : walkLoop
      ? 'walk-loop.mjs'
      : walk
        ? 'walk-nearby.mjs'
        : 'observe-position.mjs';
  const runScript = services.runScript ?? (await import(`./${scriptFile}`)).run;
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
          sourceUrl: new URL(`./${scriptFile}`, import.meta.url),
          characterLabel: account,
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
        let positionPoll;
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
            walk || walkLoop || tree
              ? {
                  interaction: tree,
                  walking: {
                    source:
                      services.assetSource ??
                      (
                        await import('../headless-experiment/client-assets-source.mjs')
                      ).createClientAssetSource(gameHost),
                  },
                }
              : undefined,
          );
          if (result.status !== 'accepted') throw new Error('LOGIN_NOT_ACCEPTED');
          session = result.session;
          console.log('Ordinary-player session accepted.');
          notify('connected');
          // Viewers of the monitor act through this same session; the host validates their input.
          notify('setControl', (packets) =>
            session.sendHumanInput(packets, AbortSignal.timeout(2000)),
          );
          if (walk || walkLoop || tree) await prepareWalking(session, stop.signal, notify);
          keepalive = setInterval(() => {
            void session.keepAlive(AbortSignal.timeout(2000)).catch(() => {
              if (!running) return;
              notify('event', { type: 'session', name: 'keepalive-failed', level: 'error' });
              session.close();
              stop.abort();
            });
          }, 1000);
          if (monitor) {
            let previousPosition = '';
            const observePosition = () => {
              try {
                const position = session.player.position();
                const key = JSON.stringify(position);
                if (key !== previousPosition) {
                  previousPosition = key;
                  notify('setPosition', position);
                }
              } catch {
                console.error('Character Monitor position observation failed; bot continues.');
              }
            };
            observePosition();
            // Item names and container styles come from the client's own verified configuration;
            // until they load, or if they fail, events carry ids only.
            const labels = createInventoryLabels({
              load: loadClientDefinitions({
                source:
                  services.assetSource ??
                  (
                    await import('../headless-experiment/client-assets-source.mjs')
                  ).createClientAssetSource(gameHost),
                checksums,
                signal: AbortSignal.any([stop.signal, AbortSignal.timeout(30000)]),
              }),
            });
            void labels.prepare();
            let evidenceLost = false;
            const observeEvidence = () => {
              if (evidenceLost) return;
              try {
                const events = session.drainEvidence();
                if (events === null) {
                  evidenceLost = true;
                  notify('event', {
                    type: 'error',
                    name: 'evidence-lost',
                    details: {
                      reason: 'server evidence log was lost; later changes are not shown',
                    },
                    level: 'warning',
                  });
                  return;
                }
                for (const item of events) {
                  const event = evidenceEvent(item, labels);
                  if (event) notify('event', event);
                }
              } catch {
                console.error('Character Monitor evidence observation failed; bot continues.');
              }
            };
            positionPoll = setInterval(() => {
              observePosition();
              observeEvidence();
            }, 250);
          }
          const delayMs = Number(env.RUNEHIVE_SCRIPT_START_DELAY_MS || 0);
          if (Number.isInteger(delayMs) && delayMs > 0 && delayMs <= 300000) {
            notify('setStep', `Waiting ${Math.round(delayMs / 1000)}s so the view can be opened`);
            await new Promise((resolve) => {
              const timer = setTimeout(resolve, delayMs);
              stop.signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), {
                once: true,
              });
            });
          }
          await runScript(
            monitor ? monitorPlayer(session.player, notify) : session.player,
            stop.signal,
          );
          clearInterval(keepalive);
          const logout = await session.requestLogout(AbortSignal.timeout(5000));
          notify('event', { type: 'session', name: 'logout', details: { status: logout.status } });
          notify('setSession', 'closed');
          console.log(`Logout outcome: ${logout.status}`);
        } catch (error) {
          notify('setSession', 'error');
          notify('setStep', 'Session unavailable; no gameplay retry was attempted');
          notify('event', { type: 'error', name: 'session-stopped', level: 'error' });
          throw error;
        } finally {
          running = false;
          notify('setControl', null);
          clearInterval(keepalive);
          clearInterval(positionPoll);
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

/** Waits briefly for a first position, then loads walking assets; a miss leaves walking unavailable. */
async function prepareWalking(session, stopSignal, notify) {
  notify('setStep', 'Waiting for a position, then loading walking assets');
  const deadline = Date.now() + 15000;
  while (
    session.player.position().status !== 'known' &&
    Date.now() < deadline &&
    !stopSignal.aborted
  )
    await new Promise((resolve) => setTimeout(resolve, 250));
  const outcome = await session.prepareWalking(
    AbortSignal.any([stopSignal, AbortSignal.timeout(30000)]),
  );
  console.log(`Walking assets: ${outcome.status}`);
  notify('event', {
    type: 'script',
    name: 'walking-assets',
    details: { status: outcome.status },
    level: outcome.status === 'ready' ? 'success' : 'warning',
  });
}
