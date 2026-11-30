import type { Duplex } from 'node:stream';
import { openSession } from './session/client-session.ts';
import { SocketTransport } from './session/socket-transport.ts';
import type { SessionTransport } from './session/client-session.ts';
import type { SessionLoginInputs } from './session/login-session.ts';
import type { PositionObservation } from './state/position.ts';

/** Host-owned transport for one login and its subsequent ordered stream. */
export type HostTransport = SessionTransport;
/** Per-session inputs owned by the host; never pass these to scripts or logs. */
export type HostLoginInputs = SessionLoginInputs;
/** A position-capability view containing no credentials or lifecycle authority. */
export type PlayerView = Readonly<{ position: () => PositionObservation }>;
/** Session lifecycle authority retained by the trusted host. */
export type HostSession = Readonly<{
  player: PlayerView;
  keepAlive: (signal: AbortSignal) => Promise<void>;
  requestLogout: (signal: AbortSignal) => Promise<Readonly<{ status: 'closed' | 'unknown' }>>;
  close: () => void;
}>;
/** One ordinary-player login result without credential material. */
export type HostLoginResult =
  | Readonly<{ status: 'accepted'; session: HostSession }>
  | Readonly<{ status: 'rejected'; code: number }>
  | Readonly<{ status: 'elevated-permission' }>;
export type { PositionObservation, Tile } from './state/position.ts';

/** Transfers a Node duplex stream to a host-owned session transport. */
export function createHostTransport(socket: Duplex): HostTransport {
  return new SocketTransport(socket);
}

/** Opens one ordinary-player session; transport, credentials and deadlines remain host-owned. */
export async function openHostSession(
  transport: HostTransport,
  inputs: HostLoginInputs,
  signal: AbortSignal,
): Promise<HostLoginResult> {
  try {
    const result = await openSession(transport, inputs, signal);
    if (result.status !== 'accepted') return result;
    const internal = result.session;
    const player: PlayerView = Object.freeze({ position: () => internal.position() });
    const session: HostSession = Object.freeze({
      player,
      keepAlive: async (deadline: AbortSignal) => {
        try {
          await internal.keepAlive(deadline);
        } catch {
          throw new Error('KEEPALIVE_FAILED');
        }
      },
      requestLogout: (deadline: AbortSignal) => internal.requestLogout(deadline),
      close: () => internal.close(),
    });
    return { status: 'accepted', session };
  } catch {
    try {
      transport.close();
    } catch {
      // The host transport failed while closing; do not expose its error text.
    }
    throw new Error('HOST_SESSION_FAILED');
  }
}
