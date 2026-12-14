import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { createHostTransport } from '../../packages/headless-client/src/index.ts';
import {
  encodeLogin,
  loginRoute,
  validateLogin,
} from '../../packages/headless-client/src/protocol/login.ts';
import { Isaac } from '../../packages/headless-client/src/protocol/isaac.ts';

/** Owns one serialized, idle-expiring staff connection; no grant is retried. */
export function createDevGrantSession({
  host,
  account,
  password,
  checksums,
  connect = net.createConnection,
  makeTransport = createHostTransport,
  random = randomBytes,
  idleMs = 300000,
}) {
  let transport;
  let cipher;
  let timer;
  let keepalive;
  let queue = Promise.resolve();
  let stopped = false;
  const shutdown = new AbortController();

  /** Discards a connection after idle, failure, or shutdown. */
  function disconnect() {
    clearTimeout(timer);
    clearInterval(keepalive);
    timer = undefined;
    keepalive = undefined;
    const old = transport;
    transport = undefined;
    cipher = undefined;
    old?.close();
  }

  /** Logs in on demand; the rights byte cannot establish command authorization. */
  async function login(signal, setStage) {
    const inputs = {
      account,
      password,
      checksums,
      clientSeed: random(8),
      deviceId: random(4).readUInt32BE() & 0x7fffffff,
    };
    validateLogin({ ...inputs, serverSeed: new Uint8Array(8) });
    if (signal.aborted) throw new Error('DEV_GRANT_ABORTED');
    const current = makeTransport(connect({ host, port: 43594 }));
    transport = current;
    await current.write(Uint8Array.of(14, loginRoute(account)), signal);
    const hello = await current.readExactly(9, signal);
    if (hello[8] !== 0) throw new Error('DEV_LOGIN_REFUSED');
    setStage('login');
    const serverSeed = await current.readExactly(8, signal);
    const login = encodeLogin({ ...inputs, serverSeed });
    await current.write(login.packet, signal);
    const response = await current.readExactly(1, signal);
    if (response[0] !== 2) throw new Error('DEV_LOGIN_REFUSED');
    setStage('permissions');
    const flags = await current.readExactly(2, signal);
    if (flags.length !== 2 || flags[0] !== 2) throw new Error('DEV_PERMISSION_REFUSED');
    if (
      typeof current.watchFailure === 'function' &&
      typeof current.startStreaming === 'function'
    ) {
      current.watchFailure(() => {
        if (transport === current) disconnect();
      });
      current.startStreaming(() => {});
    }
    if (signal.aborted || transport !== current) throw new Error('DEV_GRANT_ABORTED');
    cipher = new Isaac(login.seeds);
    keepalive = setInterval(() => {
      queue = queue.then(async () => {
        if (transport !== current || !cipher || stopped) return;
        try {
          await current.write(
            Uint8Array.of((120 + cipher.nextInt) & 255),
            AbortSignal.any([shutdown.signal, AbortSignal.timeout(2000)]),
          );
        } catch {
          if (transport === current) disconnect();
        }
      });
    }, 10000);
    keepalive.unref();
  }

  /** Sends one command once, retaining uncertainty on any failed write. */
  async function send({ target, item, count, signal }) {
    if (
      !/^[A-Za-z0-9_]{1,12}$/.test(target) ||
      !/^[a-z0-9_]{1,80}$/.test(item) ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      count > 2147483647
    )
      throw new Error('INVALID_DEV_GRANT');
    const command = `giveother ${target} ${item} ${count}`;
    if (Buffer.byteLength(command, 'ascii') + 1 > 255) throw new Error('INVALID_DEV_GRANT');
    const combined = AbortSignal.any([signal, shutdown.signal]);
    let stage = 'handshake';
    if (combined.aborted) return { status: 'unknown', stage: 'before-command' };
    clearTimeout(timer);
    timer = undefined;
    try {
      if (!transport) await login(combined, (value) => (stage = value));
      if (combined.aborted || !transport || !cipher) throw new Error('DEV_GRANT_ABORTED');
      stage = 'command';
      const body = Buffer.from(`${command}\n`, 'ascii');
      await transport.write(
        Buffer.concat([Buffer.from([(224 + cipher.nextInt) & 255, body.length]), body]),
        combined,
      );
      if (transport && !stopped) {
        timer = setTimeout(disconnect, idleMs);
        timer.unref();
      }
      return { status: 'submitted' };
    } catch {
      disconnect();
      return { status: 'unknown', stage };
    }
  }

  return {
    /** Queues requests without overlapping writes or reusing a failed connection. */
    grant(options) {
      const result = queue.then(() => send(options));
      queue = result.catch(() => {});
      return result;
    },
    /** Stops queued and in-flight work and closes the staff connection. */
    close() {
      stopped = true;
      shutdown.abort();
      disconnect();
    },
  };
}
