import net from 'node:net';
import { randomBytes } from 'node:crypto';
import {
  createHostTransport,
  openHostSession,
} from '../../../packages/headless-client/src/index.ts';

const host = process.env.RUNEHIVE_EXPERIMENT_HOST ?? '127.0.0.1';
const account = process.env.RUNEHIVE_EXPERIMENT_ACCOUNT;
if (!account) throw new Error('ACCOUNT_REQUIRED');
const response = await fetch(`http://${host}:8888/crc`, { signal: AbortSignal.timeout(10000) });
if (!response.ok) throw new Error('CACHE_UNAVAILABLE');
const checksums = new Uint8Array(await response.arrayBuffer());
const transport = createHostTransport(net.createConnection({ host, port: 43594 }));
const opened = await openHostSession(
  transport,
  { account, password: account, deviceId: 487027, checksums, clientSeed: randomBytes(8) },
  AbortSignal.timeout(15000),
);
if (opened.status !== 'accepted') {
  console.log(JSON.stringify({ outcome: 'unknown', reason: opened.status }));
  process.exitCode = 1;
} else {
  const { session } = opened;
  const keepalive = setInterval(() => {
    void session.keepAlive(AbortSignal.timeout(2000)).catch(() => session.close());
  }, 1000);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    const deadline = performance.now() + 6000;
    while (session.player.position().status === 'unknown' && performance.now() < deadline)
      await sleep(100);
    const position = session.player.position();
    clearInterval(keepalive);
    const logout = await session.requestLogout(AbortSignal.timeout(5000));
    console.log(
      JSON.stringify({
        outcome: position.status === 'known' ? 'position-observed' : 'unknown',
        position,
        logout,
      }),
    );
    if (position.status !== 'known' || logout.status !== 'closed') process.exitCode = 1;
  } finally {
    clearInterval(keepalive);
    session.close();
  }
}
