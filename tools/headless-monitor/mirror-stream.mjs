import { Buffer } from 'node:buffer';
import { PublicChatTracker } from '../../packages/headless-client/src/state/public-chat.ts';
import { Isaac } from '../../packages/headless-client/src/protocol/isaac.ts';
import { PacketStream } from '../../packages/headless-client/src/protocol/packet-stream.ts';
import { SERVER_PACKETS } from '../../packages/headless-client/src/protocol/server-packets.ts';

/**
 * Mirrors one accepted session's server packets with an independent viewer cipher.
 * The browser's synthetic login uses four zero seed words, so its incoming ISAAC
 * uses four 50s. Real login seeds and all outgoing bytes stay with the host.
 * The replay is bounded and discarded on overflow, framing loss or disconnect.
 */
export function createMirrorTransport(
  transport,
  clientSeed,
  maxBytes = 8 * 1024 * 1024,
  options = {},
) {
  if (!(clientSeed instanceof Uint8Array) || clientSeed.length !== 8)
    throw new Error('INVALID_MIRROR_SEED');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 32 * 1024 * 1024)
    throw new Error('INVALID_MIRROR_LIMIT');
  const client = Buffer.from(clientSeed);
  let serverSeed;
  let readNumber = 0;
  let state = 'waiting';
  let total = 0;
  let frames = [];
  let frameTimes = [];
  const now = options.now ?? Date.now;
  if (typeof now !== 'function') throw new Error('INVALID_MIRROR_CLOCK');
  let decoder;
  let viewerCipher;
  const subscribers = new Set();
  const chatTracker = new PublicChatTracker();
  /** Discards unusable replay and explicitly tells viewers not to treat it as current. */
  function invalidate() {
    if (state === 'unavailable') return;
    state = 'unavailable';
    frames = [];
    frameTimes = [];
    total = 0;
    client.fill(0);
    serverSeed?.fill(0);
    serverSeed = undefined;
    decoder = undefined;
    viewerCipher = undefined;
    for (const subscriber of subscribers) {
      try {
        subscriber({ type: 'unavailable' });
      } catch {
        subscribers.delete(subscriber);
      }
    }
  }
  /** Re-encodes one packet with the viewer cipher and delivers it; false once replay is unusable. */
  function publish(opcode, payload, definition) {
    const prefix = definition.length === -1 ? 1 : definition.length === -2 ? 2 : 0;
    const bytes = Buffer.alloc(1 + prefix + payload.length);
    bytes[0] = (opcode + viewerCipher.nextInt) & 255;
    if (prefix === 1) bytes[1] = payload.length;
    if (prefix === 2) bytes.writeUInt16BE(payload.length, 1);
    bytes.set(payload, 1 + prefix);
    if (total + bytes.length > maxBytes || frames.length >= 65536) {
      invalidate();
      return false;
    }
    const time = now();
    if (!Number.isSafeInteger(time) || time < 0) throw new Error('INVALID_MIRROR_CLOCK');
    frameTimes.push(Math.max(frameTimes.at(-1) ?? 0, time));
    frames.push(bytes);
    total += bytes.length;
    for (const subscriber of subscribers) {
      try {
        subscriber({ type: 'frame', bytes: Uint8Array.from(bytes) });
      } catch {
        subscribers.delete(subscriber);
      }
    }
    return true;
  }
  /** Publishes copied, re-encoded frames without exposing the real ISAAC key. */
  function receive(chunk) {
    if (state !== 'recording') return;
    try {
      const packets = decoder.push(chunk);
      if (decoder.error) {
        invalidate();
        return;
      }
      for (const packet of packets) {
        // The viewer can omit the login notice without consuming a viewer cipher value.
        if (options.omitLastLogin && packet.opcode === 91) continue;
        const definition = SERVER_PACKETS.get(packet.opcode);
        if (!definition) {
          invalidate();
          return;
        }
        if (packet.opcode === 167) chatTracker.apply(packet.payload);
        if (!publish(packet.opcode, packet.payload, definition)) return;
      }
    } catch {
      invalidate();
    }
  }
  const wrapped = {
    async readExactly(count, signal) {
      const bytes = await transport.readExactly(count, signal);
      if (readNumber === 1 && count === 8 && bytes.length === 8) serverSeed = Buffer.from(bytes);
      readNumber++;
      return bytes;
    },
    write(data, signal) {
      return transport.write(data, signal);
    },
    close() {
      invalidate();
      transport.close();
    },
    watchFailure(listener) {
      transport.watchFailure((reason) => {
        invalidate();
        listener(reason);
      });
    },
    startStreaming(receiver) {
      if (serverSeed && state === 'waiting') {
        const words = [
          client.readInt32BE(0),
          client.readInt32BE(4),
          serverSeed.readInt32BE(0),
          serverSeed.readInt32BE(4),
        ];
        decoder = new PacketStream(
          new Isaac(words.map((word) => (word + 50) | 0)),
          SERVER_PACKETS,
          65535,
        );
        viewerCipher = new Isaac([50, 50, 50, 50]);
        state = 'recording';
        serverSeed.fill(0);
        serverSeed = undefined;
        client.fill(0);
      } else invalidate();
      transport.startStreaming((chunk) => {
        receive(chunk);
        receiver(chunk);
      });
    },
  };
  return Object.freeze({
    transport: Object.freeze(wrapped),
    /**
     * Shows the character's own public message in viewers, as the graphical client does locally
     * when a person types it. This adds a synthetic player update to the viewer replay only; the
     * game session never sees it. Returns false if the replay cannot take it.
     */
    echoLocalChat(packed) {
      const others = chatTracker.visibleCount;
      if (
        state !== 'recording' ||
        others === null ||
        others > 255 ||
        !(packed instanceof Uint8Array) ||
        packed.length < 1 ||
        packed.length > 255
      )
        return false;
      // Local player: updated, no movement. Then every other player in view: no update. Then end.
      const bits = [
        '1',
        '00',
        others.toString(2).padStart(8, '0'),
        '0'.repeat(others),
        '11111111111',
      ].join('');
      const padded = bits.padEnd(Math.ceil(bits.length / 8) * 8, '0');
      const header = Buffer.from(padded.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
      // Mask 0x40: colour, effect, rights, packed length, then the packed text.
      const payload = Buffer.concat([header, Buffer.from([0x40, 0, 0, 0, packed.length]), packed]);
      return publish(167, payload, SERVER_PACKETS.get(167));
    },
    /** Returns the availability of a complete, ordered replay. */
    status: () => state,
    /** Describes the retained replay without exposing packet content. */
    range() {
      if (state !== 'recording' || frames.length === 0) return null;
      return {
        start: frameTimes[0],
        end: frameTimes.at(-1),
        packets: frames.length,
        bytes: total,
        maxPackets: 65536,
        maxBytes,
      };
    },
    /** Returns a bounded detached prefix ending at an observed host timestamp. */
    snapshot(at) {
      if (
        !Number.isSafeInteger(at) ||
        state !== 'recording' ||
        frames.length === 0 ||
        at < frameTimes[0] ||
        at > frameTimes.at(-1)
      )
        return null;
      const result = [];
      for (let i = 0; i < frames.length && frameTimes[i] <= at; i++)
        result.push(Uint8Array.from(frames[i]));
      return result;
    },
    /** Delivers replay then live frames to one trusted host-side consumer. */
    subscribe(subscriber) {
      if (typeof subscriber !== 'function') throw new Error('INVALID_MIRROR_SUBSCRIBER');
      if (state === 'unavailable') {
        subscriber({ type: 'unavailable' });
        return () => {};
      }
      subscribers.add(subscriber);
      try {
        for (const frame of frames) subscriber({ type: 'frame', bytes: Uint8Array.from(frame) });
      } catch (error) {
        subscribers.delete(subscriber);
        throw error;
      }
      return () => subscribers.delete(subscriber);
    },
  });
}
