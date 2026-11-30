import { Isaac } from '../protocol/isaac.ts';
import { encodeLogin, loginRoute, validateLogin } from '../protocol/login.ts';
import type { LoginInputs } from '../protocol/login.ts';

/** Transport supplied by a host; reads must reject on closure or cancellation. */
export type LoginTransport = {
  readExactly(count: number, signal: AbortSignal): Promise<Uint8Array>;
  write(data: Uint8Array, signal: AbortSignal): Promise<void>;
  close(): void;
};

/** Inputs supplied privately by the host; the server seed is received from the server. */
export type SessionLoginInputs = Omit<LoginInputs, 'serverSeed'>;

/** Result of a single login attempt, without retaining credentials in returned state. */
export type LoginResult =
  | Readonly<{ status: 'rejected'; code: number }>
  | Readonly<{ status: 'elevated-permission' }>
  | Readonly<{ status: 'accepted'; outgoing: Isaac; incoming: Isaac }>;

/** Negotiates one session; rejection and elevated permissions close the transport. */
export async function loginSession(
  transport: LoginTransport,
  inputs: SessionLoginInputs,
  signal: AbortSignal,
): Promise<LoginResult> {
  try {
    validateLogin({ ...inputs, serverSeed: new Uint8Array(8) });
    if (signal.aborted) throw new Error('LOGIN_ABORTED');
    await transport.write(Uint8Array.of(14, loginRoute(inputs.account)), signal);
    const hello = await transport.readExactly(9, signal);
    if (hello.length !== 9) throw new Error('INVALID_HANDSHAKE');
    const helloCode = hello[8] ?? 255;
    if (helloCode !== 0) {
      transport.close();
      return { status: 'rejected', code: helloCode };
    }
    const serverSeed = await transport.readExactly(8, signal);
    const request = encodeLogin({ ...inputs, serverSeed });
    await transport.write(request.packet, signal);
    const reply = await transport.readExactly(1, signal);
    if (reply.length !== 1) throw new Error('INVALID_LOGIN_RESPONSE');
    const code = reply[0] ?? 255;
    if (code !== 2) {
      transport.close();
      return { status: 'rejected', code };
    }
    const flags = await transport.readExactly(2, signal);
    if (flags.length !== 2) throw new Error('INVALID_LOGIN_FLAGS');
    if (flags[0] !== 0) {
      transport.close();
      return { status: 'elevated-permission' };
    }
    return {
      status: 'accepted',
      outgoing: new Isaac(request.seeds),
      incoming: new Isaac(request.seeds.map((seed) => (seed + 50) | 0)),
    };
  } catch (error) {
    transport.close();
    throw error;
  }
}
