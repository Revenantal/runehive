import path from 'node:path';
import { startBotServiceHost } from './service-host.mjs';

let host;
let started = false;
process.once('message', async (message) => {
  if (
    started ||
    !message ||
    typeof message.stateDirectory !== 'string' ||
    typeof message.root !== 'string' ||
    !path.isAbsolute(message.root) ||
    typeof message.monitor !== 'boolean' ||
    typeof message.debug !== 'boolean' ||
    (message.debug && !message.monitor) ||
    typeof message.devGrants !== 'boolean' ||
    (message.devGrants &&
      (!message.monitor ||
        typeof message.devAccount !== 'string' ||
        typeof message.devPassword !== 'string' ||
        !message.devAccount ||
        !message.devPassword))
  )
    return;
  started = true;
  try {
    const rawPort = process.env.RUNEHIVE_MONITOR_PORT || '4310';
    if (!/^\d{1,5}$/.test(rawPort) || Number(rawPort) < 1 || Number(rawPort) > 65535)
      throw new Error('INVALID_MONITOR_PORT');
    host = await startBotServiceHost({
      stateDirectory: message.stateDirectory,
      recoveryDirectory: path.join(message.root, '.runehive', 'recovery'),
      monitorEnabled: message.monitor,
      debugEnabled: message.debug,
      devGrants: message.devGrants,
      devGrantExpectedItems: message.devGrants
        ? JSON.parse(process.env.RUNEHIVE_DEV_GRANT_EXPECTED_ITEMS || '{}')
        : {},
      devCredentials: message.devGrants
        ? { account: message.devAccount, password: message.devPassword }
        : undefined,
      gameHost: process.env.RUNEHIVE_EXPERIMENT_HOST || '127.0.0.1',
      monitorBind: process.env.RUNEHIVE_MONITOR_BIND || '127.0.0.1',
      monitorPort: Number(rawPort),
    });
    if (process.connected) process.send({ ok: true }, () => process.disconnect());
  } catch {
    if (process.connected) process.send({ ok: false }, () => process.disconnect());
    process.exitCode = 1;
  }
});

/** Requests the same bounded shutdown for an operating-system stop signal. */
function stop() {
  if (host)
    void host.close().catch(() => {
      process.exitCode = 1;
    });
  else process.exitCode = 1;
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
