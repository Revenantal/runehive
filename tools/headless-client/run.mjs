import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { createHostTransport, openHostSession } from '../../packages/headless-client/src/index.ts';
import { withOptionalMonitor } from './optional-monitor.mjs';
import { evidenceEvent, monitorPlayer } from './monitor-player.mjs';
import { labelledPlayer } from './labelled-player.mjs';
import { createWorldObserver } from './world-observer.mjs';
import { createInventoryLabels, loadClientDefinitions } from './inventory-labels.mjs';
import { loadSampleScript, scriptNames } from './script-catalogue.mjs';
import { createScriptRunner } from './script-runner.mjs';
import { buildInterruptionReport } from './interruption-report.mjs';
import { actionMethods, createActionGate } from './action-gate.mjs';
import { createEventScriptRunner } from './event-script-runner.mjs';
import {
  loadEventScriptCatalogue,
  loadEventScript,
  eventScriptSlots,
} from './event-script-catalogue.mjs';
import { sendDevGrant } from './dev-grant.mjs';
import { observedGrant } from './dev-grant-evidence.mjs';
import { withLocalJourney } from './script-local-journey.mjs';

/** Which durable interaction category each player action belongs to; no targets are stored. */
const interactionCategory = Object.freeze({
  interact: 'location',
  interactNpc: 'npc',
  talkTo: 'npc',
  continueDialogue: 'dialogue',
  chooseDialogue: 'dialogue',
  interactInventory: 'inventory',
  useInventoryOnInventory: 'inventory',
  pressMainButton: 'interface',
  setRunMode: 'interface',
  setBankMode: 'interface',
  interactContainer: 'inventory',
  withdrawX: 'inventory',
});

/** Runs one trusted script against one formal host-owned ordinary-player session. */
export async function runFormalClient({
  monitorEnabled = false,
  debugEnabled = false,
  devGrants = false,
  recovery = false,
  script = 'general/idle.mjs',
  env = process.env,
  services = {},
} = {}) {
  if (debugEnabled && !monitorEnabled) throw new Error('DEBUG_REQUIRES_MONITOR');
  if (recovery && (!monitorEnabled || debugEnabled || devGrants))
    throw new Error('INVALID_RECOVERY_MODE');
  const fetcher = services.fetcher ?? fetch;
  const connect = services.connect ?? net.createConnection;
  const makeTransport = services.makeTransport ?? createHostTransport;
  const openSession = services.openSession ?? openHostSession;
  const scriptFile = script;
  const sealedSetting = recovery ? '0' : env.RUNEHIVE_SEALED_SAMPLES || '0';
  if (!['0', '1'].includes(sealedSetting)) throw new Error('INVALID_SEALED_SAMPLES_SETTING');
  const sealedSamples = sealedSetting === '1';
  let sealedLoader;
  let sealedEventLoader;
  if (sealedSamples) {
    // A process-local barrier cannot preserve unknown sent outcomes across restarts.
    if (
      ![
        'beforeWalk',
        'afterWalk',
        'beforeChat',
        'afterChat',
        'beforeInteraction',
        'afterInteraction',
      ].every((name) => typeof services[name] === 'function')
    )
      throw new Error('SEALED_RECOVERY_REQUIRED');
    // Verify isolation before opening a game session; never fall back to worker execution.
    const wall = await import('../script-wall/wall.mjs');
    const check = await (services.wallSelfCheck ?? wall.wallSelfCheck)();
    if (!check.ok) throw new Error('SEALED_WALL_UNAVAILABLE');
    sealedLoader = (await import('./sealed-sample-loader.mjs')).loadSealedSampleScript;
    sealedEventLoader = (await import('./sealed-event-loader.mjs')).loadSealedEventScript;
  }
  // A test may supply the script's code; real runs only ever load the fixed sample scripts.
  const loadScript = sealedSamples
    ? (name) => sealedLoader(name, services.runSealedScript)
    : services.runScript
      ? async () => ({ run: services.runScript, source: '// supplied by the test\n' })
      : loadSampleScript;
  // Non-idle scripts and monitor sessions get walking and interaction prepared up front;
  // a script only acts on capabilities its code actually calls.
  const capable = scriptFile !== 'general/idle.mjs' || monitorEnabled;
  const suppliedAccount = env.RUNEHIVE_EXPERIMENT_ACCOUNT;
  const suppliedPassword = env.RUNEHIVE_EXPERIMENT_PASSWORD;
  if (!suppliedAccount && suppliedPassword) throw new Error('RUNEHIVE_EXPERIMENT_ACCOUNT_REQUIRED');
  const account = suppliedAccount || `m${randomBytes(5).toString('hex')}`;
  const password =
    suppliedPassword || (suppliedAccount ? account : randomBytes(10).toString('hex'));
  const devAccount = env.RUNEHIVE_DEV_ACCOUNT;
  const devPassword = env.RUNEHIVE_DEV_PASSWORD;
  if (
    devGrants &&
    ((!services.sendDevGrant && (!devAccount || !devPassword)) ||
      (devAccount && devAccount.toLowerCase() === account.toLowerCase()) ||
      !/^[A-Za-z0-9_]{1,12}$/.test(account))
  )
    throw new Error('DEV_GRANT_CONFIGURATION_REQUIRED');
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
          sourceUrl: new URL(`./scripts/${scriptFile}`, import.meta.url),
          scriptChoices: scriptNames,
          devGrantsEnabled: devGrants,
          debugEnabled,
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
        let recoveryBlocked = false;
        let inFlightActions = 0;
        let grantBusy = false;
        /** Isolates optional observer failures from the bot session. */
        function notify(method, ...args) {
          try {
            if (typeof monitor?.[method] === 'function') monitor[method](...args);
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
          const assetSource =
            services.assetSource ??
            (
              await import('../headless-experiment/client-assets-source.mjs')
            ).createClientAssetSource(gameHost);
          const labels = createInventoryLabels({
            load: loadClientDefinitions({
              source: assetSource,
              checksums,
              signal: AbortSignal.any([stop.signal, AbortSignal.timeout(30000)]),
            }),
          });
          const result = await openSession(
            transport,
            {
              account,
              password,
              deviceId: services.deviceId ?? randomBytes(4).readUInt32BE() & 0x7fffffff,
              checksums,
              clientSeed,
            },
            AbortSignal.any([stop.signal, AbortSignal.timeout(15000)]),
            capable
              ? {
                  interaction: scriptFile !== 'general/idle.mjs' || monitorEnabled,
                  chat: true,
                  groundOptions: (item) =>
                    labels.groundOptions(item)?.map((option) => option.number) ?? null,
                  walking: { source: assetSource },
                  dialogue: {
                    source: assetSource,
                    inventoryOptions: (item) =>
                      labels.inventoryOptions(item)?.map((option) => option.number) ?? null,
                    npcOptions: (type) =>
                      labels.npc(type)?.options.map((option) => option.number) ?? null,
                  },
                }
              : undefined,
          );
          if (result.status !== 'accepted') throw new Error('LOGIN_NOT_ACCEPTED');
          session = result.session;
          void labels.prepare();
          console.log('Ordinary-player session accepted.');
          try {
            services.onConnected?.();
          } catch {
            console.error('Bot lifecycle observer failed; session continues.');
          }
          notify('connected');
          const recoveryDeadline = recovery
            ? AbortSignal.timeout(services.recoveryWindowMs ?? 60000)
            : null;
          // Viewers of the monitor act through this same session; the host validates their input.
          if (!recovery)
            notify('setControl', async (packets) => {
              if (stop.signal.aborted) throw new Error('SESSION_STOPPING');
              if (recoveryBlocked || grantBusy) throw new Error('ACTION_RECOVERY_REQUIRED');
              // Viewer input holds no marker, but cannot overlap admission of a debug grant.
              inFlightActions++;
              try {
                return await session.sendHumanInput(packets, AbortSignal.timeout(2000));
              } finally {
                inFlightActions--;
              }
            });
          if (capable)
            await prepareWalking(
              session,
              recoveryDeadline ? AbortSignal.any([stop.signal, recoveryDeadline]) : stop.signal,
              notify,
            );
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
                  if (recovery && position.status === 'known')
                    services.onRecoveryPosition?.(position.tile);
                  previousPosition = key;
                  notify('setPosition', position);
                }
              } catch {
                console.error('Character Monitor position observation failed; bot continues.');
              }
            };
            observePosition();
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
            let chatSeq = 0;
            const observeChat = () => {
              try {
                const view = session.player.publicChat(chatSeq);
                for (const line of view.messages) {
                  chatSeq = line.seq;
                  notify('event', {
                    type: 'message',
                    name: 'public-chat',
                    details: { sender: line.sender, local: line.local, text: line.text },
                  });
                }
              } catch {
                console.error('Character Monitor chat observation failed; bot continues.');
              }
            };
            const world = createWorldObserver(labelledPlayer(session.player, labels), notify);
            world.observe();
            let refreshing = false;
            positionPoll = setInterval(() => {
              if (capable && !refreshing && session.walkingAssetsStale()) {
                refreshing = true;
                void session
                  .prepareWalking(AbortSignal.any([stop.signal, AbortSignal.timeout(30000)]))
                  .then((outcome) =>
                    notify('event', {
                      type: 'script',
                      name: 'walking-assets-refreshed',
                      details: { status: outcome.status },
                      level: outcome.status === 'ready' ? 'success' : 'warning',
                    }),
                  )
                  .catch(() => {})
                  .finally(() => {
                    refreshing = false;
                  });
              }
              observePosition();
              observeEvidence();
              observeChat();
              world.observe();
            }, 250);
          }
          let shutdownIncomplete = false;
          if (recovery) {
            notify(
              'setStep',
              'Read-only recovery: observe fresh state; previous actions remain unknown',
            );
            const until = AbortSignal.any([stop.signal, recoveryDeadline]);
            if (!until.aborted)
              await new Promise((resolve) =>
                until.addEventListener('abort', resolve, { once: true }),
              );
          } else {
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
            const monitored = monitor ? monitorPlayer(session.player, notify) : session.player;
            const observedPlayer = labelledPlayer(monitored, labels);
            /** Runs one dev grant at a time; observed inventory is evidence, not causation. */
            async function grant(source, item, count, signal) {
              if (
                !devGrants ||
                recoveryBlocked ||
                grantBusy ||
                inFlightActions > 0 ||
                typeof services.beforeInteraction !== 'function' ||
                typeof services.afterInteraction !== 'function' ||
                stop.signal.aborted ||
                signal?.aborted ||
                typeof item !== 'string' ||
                !/^[a-z0-9_]{1,80}$/.test(item) ||
                !Number.isSafeInteger(count) ||
                count < 1 ||
                count > 2147483647
              )
                throw new Error('DEV_GRANT_UNAVAILABLE');
              const baseline = session.backpackSnapshot?.();
              grantBusy = true;
              notify('markDevGrant');
              notify('event', {
                type: 'script',
                source,
                name: 'dev-grant',
                level: 'warning',
                details: { item, count, status: 'attempted', cleanEvidence: false },
              });
              try {
                recoveryBlocked = true;
                const actionId = await services.beforeInteraction('debug-grant');
                if (stop.signal.aborted || signal?.aborted)
                  return { status: 'unknown', stage: 'before-command' };
                const beforeSend = session.backpackSnapshot?.();
                const safeBaseline =
                  baseline?.status === 'known' &&
                  beforeSend?.status === 'known' &&
                  baseline.revision === beforeSend.revision;
                const result = await (services.sendDevGrant ?? sendDevGrant)({
                  actionId,
                  host: gameHost,
                  account: devAccount,
                  password: devPassword,
                  target: account,
                  item,
                  count,
                  checksums,
                  signal: AbortSignal.any([
                    stop.signal,
                    ...(signal ? [signal] : []),
                    AbortSignal.timeout(15000),
                  ]),
                });
                let outcome = {
                  status: result.status,
                  ...(result.stage ? { stage: result.stage } : {}),
                };
                const expectedItem = result.expectedItem;
                const afterSend = session.backpackSnapshot?.();
                if (
                  result.status === 'submitted' &&
                  safeBaseline &&
                  afterSend?.status === 'known' &&
                  afterSend.revision === baseline.revision &&
                  Number.isSafeInteger(expectedItem) &&
                  expectedItem >= 0
                ) {
                  for (
                    let attempt = 0;
                    attempt < 100 && !stop.signal.aborted && !signal?.aborted;
                    attempt++
                  ) {
                    const current = session.backpackSnapshot();
                    if (current.status !== 'known' || current.revision !== baseline.revision) {
                      if (
                        observedGrant(baseline, current, expectedItem, count) &&
                        !stop.signal.aborted &&
                        !signal?.aborted
                      ) {
                        // Evidence observed before cancellation remains valid while settlement waits.
                        const settled = await services.afterInteraction(actionId, {
                          status: 'completed',
                          reason: 'debug-grant-inventory-observed',
                          requestSent: true,
                        });
                        if (settled) {
                          recoveryBlocked = false;
                          outcome = { status: 'observed', item: expectedItem };
                        }
                      }
                      break;
                    }
                    await new Promise((resolve) => setTimeout(resolve, 50));
                  }
                }
                notify('event', {
                  type: 'script',
                  source,
                  name: 'dev-grant-outcome',
                  level: 'warning',
                  details: {
                    item,
                    count,
                    status: outcome.status,
                    ...(outcome.stage ? { stage: outcome.stage } : {}),
                  },
                });
                return outcome;
              } finally {
                grantBusy = false;
              }
            }
            /** Gates the run once, and reports what happened and where the character stands. */
            function gateRun(method, category, outcome) {
              const first = !recoveryBlocked;
              recoveryBlocked = true;
              if (!first) return;
              try {
                notify('event', {
                  type: 'script',
                  source: 'script',
                  name: 'interruption',
                  level: 'warning',
                  details: buildInterruptionReport({
                    method,
                    category,
                    outcome,
                    player: observedPlayer,
                    gated: true,
                  }),
                });
              } catch {
                // A reporting failure never changes whether the run is gated.
              }
            }
            const player = { ...observedPlayer };
            for (const name of actionMethods) {
              if (typeof player[name] !== 'function') continue;
              const original = player[name];
              player[name] = async (...args) => {
                if (stop.signal.aborted) throw new Error('SESSION_STOPPING');
                if (recoveryBlocked || grantBusy) throw new Error('ACTION_RECOVERY_REQUIRED');
                const walking = name === 'walkTo' && services.beforeWalk && services.afterWalk;
                const chatting = name === 'say' && services.beforeChat && services.afterChat;
                const category =
                  name === 'interact' && args[0]?.kind === 'ground-item'
                    ? 'ground-item'
                    : name === 'interact' && args[3]?.continueLevelUp === 'woodcutting'
                      ? 'location-level-up'
                      : interactionCategory[name];
                const interacting =
                  category && services.beforeInteraction && services.afterInteraction;
                if (!walking && !chatting && !interacting) {
                  try {
                    services.onAction?.();
                    const outcome = await original(...args);
                    if (
                      (outcome?.status === 'unknown' && outcome.requestSent !== false) ||
                      ['action-unresolved', 'movement-unresolved', 'action-in-progress'].includes(
                        outcome?.reason,
                      )
                    )
                      gateRun(name, category, outcome);
                    return outcome;
                  } catch (error) {
                    gateRun(name, category, { status: 'unknown', reason: 'action-error' });
                    throw error;
                  }
                }
                let id;
                try {
                  id = walking
                    ? await services.beforeWalk(args[0])
                    : interacting
                      ? await services.beforeInteraction(category)
                      : await services.beforeChat();
                } catch (error) {
                  gateRun(name, category, { status: 'unknown', reason: 'action-error' });
                  throw error;
                }
                try {
                  const outcome = stop.signal.aborted
                    ? { status: 'unknown', reason: 'cancelled-before-request', requestSent: false }
                    : await original(...args);
                  // A sent walk that lost its scene evidence mid-way, or that a person interrupted, stays
                  // pending but marked, so a fresh walk may supersede it; any other unknown still
                  // blocks further actions.
                  if (
                    walking &&
                    services.interruptWalk &&
                    outcome.status === 'unknown' &&
                    outcome.requestSent === true &&
                    [
                      'observation-invalidated',
                      'human-input-observed',
                      'handed-off-near-destination',
                    ].includes(outcome.reason)
                  ) {
                    if (!(await services.interruptWalk(id))) gateRun(name, category, outcome);
                    return outcome;
                  }
                  if (
                    (outcome.status === 'unknown' && outcome.requestSent !== false) ||
                    outcome.reason === 'action-unresolved'
                  )
                    gateRun(name, category, outcome);
                  const settled = walking
                    ? await services.afterWalk(id, outcome)
                    : interacting
                      ? await services.afterInteraction(id, outcome)
                      : await services.afterChat(id, outcome);
                  if (settled === false) gateRun(name, category, outcome);
                  return outcome;
                } catch (error) {
                  gateRun(name, category, { status: 'unknown', reason: 'action-error' });
                  throw error;
                }
              };
              const guarded = player[name];
              player[name] = async (...args) => {
                inFlightActions++;
                try {
                  return await guarded(...args);
                } finally {
                  inFlightActions--;
                }
              };
            }
            if (devGrants)
              player.devGive = (item, count, signal) => grant('script', item, count, signal);
            Object.freeze(player);
            if (devGrants) notify('setGrantControl', (item, count) => grant('viewer', item, count));
            // Event scripts react to declared triggers; the gate keeps their actions and the
            // active script's from overlapping on the one session.
            const gate = createActionGate();
            let eventScripts = null;
            try {
              eventScripts = createEventScriptRunner({
                player,
                gate,
                catalogue: await loadEventScriptCatalogue(),
                selfName: account.replaceAll('_', ' '),
                notify,
                signal: stop.signal,
                slots: eventScriptSlots,
                load: sealedSamples
                  ? (name) => sealedEventLoader(name, services.runSealedScript)
                  : loadEventScript,
              });
              eventScripts.start();
              notify('setEventScriptControl', async (action, name) => {
                if (action === 'equip') await eventScripts.equip(name);
                else if (action === 'unequip') eventScripts.unequip(name);
                else throw new Error('INVALID_EVENT_SCRIPT_ACTION');
              });
            } catch {
              console.error('Event scripts unavailable; bot continues.');
            }
            const activePlayer = gate.wrapActive(player);
            // Both execution modes use the same guarded host-owned navigation controller.
            const scriptJourney =
              typeof session.planLocalJourney === 'function' &&
              typeof activePlayer.walkTo === 'function' &&
              typeof activePlayer.interact === 'function'
                ? withLocalJourney({ session, player: activePlayer, signal: stop.signal })
                : null;
            const runner = createScriptRunner({
              player: scriptJourney?.player ?? activePlayer,
              onScriptStop: scriptJourney?.stop,
              canStart: () => !recoveryBlocked,
              graceMs: services.scriptStopGraceMs,
              load: loadScript,
              notify,
              signal: stop.signal,
              debug: debugEnabled
                ? sealedSamples
                  ? async () => {
                      throw new Error('SEALED_DEBUG_UNAVAILABLE');
                    }
                  : (services.createDebugger ??
                    (await import('./script-debugger.mjs')).createScriptDebugger)
                : undefined,
            });
            // Viewers choose among the fixed sample scripts; stopping leaves the bot logged in.
            notify('setScriptControl', async (action, name) => {
              if (action === 'start') await runner.start(name, 'viewer');
              else await runner.stop('viewer');
            });
            const { done } = await runner.start(scriptFile, 'bot');
            if (monitor) {
              // A monitored bot remains connected until the operator stops it.
              await new Promise((resolve) => {
                if (stop.signal.aborted) resolve();
                else stop.signal.addEventListener('abort', resolve, { once: true });
              });
              eventScripts?.stop();
              await runner.stop('bot').catch(() => {
                shutdownIncomplete = true;
              });
            } else {
              await done;
              // A timeout is not permission to disconnect or interrupt an uncertain game action.
              if (sealedSamples && recoveryBlocked && !stop.signal.aborted)
                await new Promise((resolve) =>
                  stop.signal.addEventListener('abort', resolve, { once: true }),
                );
            }
          }
          clearInterval(keepalive);
          const logout =
            recoveryBlocked || inFlightActions > 0 || grantBusy || shutdownIncomplete
              ? { status: 'unknown' }
              : await session.requestLogout(AbortSignal.timeout(5000));
          notify('event', { type: 'session', name: 'logout', details: { status: logout.status } });
          notify('setSession', 'closed');
          console.log(`Logout outcome: ${logout.status}`);
          try {
            services.onLogout?.(logout.status);
          } catch {
            console.error('Bot lifecycle observer failed; session continues.');
          }
        } catch (error) {
          notify('setSession', 'error');
          notify('setStep', 'Session unavailable; no gameplay retry was attempted');
          notify('event', { type: 'error', name: 'session-stopped', level: 'error' });
          throw error;
        } finally {
          running = false;
          notify('setControl', null);
          notify('setScriptControl', null);
          if (devGrants) notify('setGrantControl', null);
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
