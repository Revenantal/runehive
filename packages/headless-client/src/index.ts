import type { Duplex } from 'node:stream';
import { openSession } from './session/client-session.ts';
import { SocketTransport } from './session/socket-transport.ts';
import type { SessionTransport } from './session/client-session.ts';
import type { SessionLoginInputs } from './session/login-session.ts';
import type { PositionObservation, Tile } from './state/position.ts';
import { HostWalking, describeWalk } from './session/host-walking.ts';
import type { WalkOutcome } from './session/host-walking.ts';
import type { ClientAssetSource } from './navigation/client-assets.ts';
import type { ClientSession } from './session/client-session.ts';

/** Host-owned transport for one login and its subsequent ordered stream. */
export type HostTransport = SessionTransport;
/** Per-session inputs owned by the host; never pass these to scripts or logs. */
export type HostLoginInputs = SessionLoginInputs;
/** Optional host-granted walking; asset transport stays with the host. */
export type HostSessionOptions = Readonly<{ walking?: Readonly<{ source: ClientAssetSource }> }>;
export type { ClientAssetSource } from './navigation/client-assets.ts';
export type { WalkOutcome } from './session/host-walking.ts';
/** A capability view containing no credentials or lifecycle authority. `walkTo` exists only if the host enabled walking. */
export type PlayerView = Readonly<{
  position: () => PositionObservation;
  walkTo?: (destination: Tile, signal: AbortSignal) => Promise<WalkOutcome>;
}>;
/** Session lifecycle authority retained by the trusted host. */
export type HostSession = Readonly<{
  player: PlayerView;
  prepareWalking: (signal: AbortSignal) => Promise<Readonly<{ status: 'ready' | 'unavailable' }>>;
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
  options: HostSessionOptions = {},
): Promise<HostLoginResult> {
  try {
    const walking = options.walking
      ? new HostWalking(options.walking.source, inputs.checksums)
      : null;
    let internalRef: ClientSession | null = null;
    const result = await openSession(
      transport,
      inputs,
      signal,
      walking
        ? (freshness) => (internalRef ? walking.scene(freshness, internalRef) : null)
        : undefined,
    );
    if (result.status !== 'accepted') return result;
    const internal = result.session;
    internalRef = internal;
    const player: PlayerView = Object.freeze({
      position: () => internal.position(),
      ...(walking
        ? {
            walkTo: async (destination: Tile, deadline: AbortSignal) =>
              walking.prepared
                ? describeWalk(await internal.moveTo(destination, deadline))
                : describeWalk({ status: 'unknown', reason: 'walking-not-prepared' }),
          }
        : {}),
    });
    const session: HostSession = Object.freeze({
      player,
      prepareWalking: async (deadline: AbortSignal) =>
        walking && (await walking.prepare(internal.position(), deadline))
          ? { status: 'ready' as const }
          : { status: 'unavailable' as const },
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
