import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { createHostTransport } from '../../packages/headless-client/src/index.ts';
import {
  encodeLogin,
  loginRoute,
  validateLogin,
} from '../../packages/headless-client/src/protocol/login.ts';
import { Isaac } from '../../packages/headless-client/src/protocol/isaac.ts';

/** Sends one validated giveother command using a separate elevated account, then requests logout. */
export async function sendDevGrant({
  host,
  account,
  password,
  target,
  item,
  count,
  checksums,
  signal,
  connect = net.createConnection,
  makeTransport = createHostTransport,
  random = randomBytes,
}) {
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
  const inputs = {
    account,
    password,
    checksums,
    clientSeed: random(8),
    deviceId: random(4).readUInt32BE() & 0x7fffffff,
  };
  validateLogin({ ...inputs, serverSeed: new Uint8Array(8) });
  if (signal.aborted) throw new Error('DEV_GRANT_ABORTED');
  const transport = makeTransport(connect({ host, port: 43594 }));
  let submitted = false;
  let stage = 'handshake';
  try {
    await transport.write(Uint8Array.of(14, loginRoute(account)), signal);
    const hello = await transport.readExactly(9, signal);
    if (hello[8] !== 0) throw new Error('DEV_LOGIN_REFUSED');
    stage = 'login';
    const serverSeed = await transport.readExactly(8, signal);
    const login = encodeLogin({ ...inputs, serverSeed });
    await transport.write(login.packet, signal);
    const response = await transport.readExactly(1, signal);
    if (response[0] !== 2) throw new Error('DEV_LOGIN_REFUSED');
    stage = 'permissions';
    const flags = await transport.readExactly(2, signal);
    // The pinned server caps the login rights byte at 2, even for level 3 staff.
    // The byte cannot prove level 3; the server enforces command authorization.
    if (flags.length !== 2 || flags[0] !== 2) throw new Error('DEV_PERMISSION_REFUSED');
    let observeClose = () => {};
    let closed;
    if (
      typeof transport.watchFailure === 'function' &&
      typeof transport.startStreaming === 'function'
    ) {
      closed = new Promise((resolve) => {
        observeClose = resolve;
      });
      transport.watchFailure(observeClose);
      transport.startStreaming(() => {});
    }
    stage = 'command';
    const cipher = new Isaac(login.seeds);
    const body = Buffer.from(`${command}\n`, 'ascii');
    await transport.write(
      Buffer.concat([Buffer.from([(224 + cipher.nextInt) & 255, body.length]), body]),
      signal,
    );
    submitted = true;
    stage = 'logout';
    // A logout request is not confirmation that the command succeeded or that logout completed.
    await transport.write(Uint8Array.of((9 + cipher.nextInt) & 255, 9, 154), signal);
    if (closed) {
      let timer;
      try {
        await Promise.race([
          closed,
          new Promise((resolve) => {
            timer = setTimeout(resolve, 3000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
    return { status: 'submitted' };
  } catch {
    return { status: submitted ? 'submitted' : 'unknown', stage };
  } finally {
    transport.close();
  }
}
