import { createMirrorTransport } from '../headless-monitor/mirror-stream.mjs';
import { packWord } from '../../packages/headless-client/src/protocol/word-pack.ts';
import { startReplayForwarder } from '../headless-monitor/replay-forwarder.mjs';

const updates = new Set([
  'setPosition',
  'setStep',
  'setScript',
  'setDebug',
  'setEventScripts',
  'setSession',
  'event',
]);

/** Bridges one worker's observations and rekeyed replay to its supervising service. */
export function createWorkerMonitor({ send, createMirror = createMirrorTransport }) {
  if (typeof send !== 'function') throw new Error('INVALID_MONITOR_CHANNEL');
  let active = true;
  let control = null;
  let scriptControl = null;
  let eventScriptControl = null;
  let grantControl = null;
  let replay;
  let mirror;
  let pending = 0;
  let pendingBytes = 0;
  /** Invalidates monitoring without closing the bot's game transport. */
  function fail() {
    if (!active) return;
    active = false;
    control = null;
    scriptControl = null;
    eventScriptControl = null;
    grantControl = null;
    replay?.close();
    try {
      send({ type: 'monitor-unavailable' }, () => {});
    } catch {
      /* The bot remains online. */
    }
  }
  /** Sends a bounded observation and disables the monitor if IPC becomes congested. */
  function emit(message) {
    if (!active) return;
    let size;
    try {
      size = Buffer.byteLength(JSON.stringify(message));
    } catch {
      return fail();
    }
    if (pending >= 64 || size > 96 * 1024 || pendingBytes + size > 1024 * 1024) return fail();
    pending++;
    pendingBytes += size;
    try {
      send(message, (error) => {
        pending--;
        pendingBytes -= size;
        if (error) fail();
      });
    } catch {
      fail();
    }
  }
  const attachment = {
    /** Mirrors only incoming packets and returns the original host-owned transport wrapper. */
    wrapTransport(transport, seed) {
      mirror = createMirror(transport, seed, undefined, { omitLastLogin: true });
      replay = startReplayForwarder({
        mirror,
        send: (message, callback) => send({ type: 'monitor-replay', replay: message }, callback),
        onUnavailable: fail,
      });
      return mirror.transport;
    },
    setPosition: (value) => emit({ type: 'monitor-update', method: 'setPosition', value }),
    setStep: (value) => emit({ type: 'monitor-update', method: 'setStep', value }),
    setScript: (value) => emit({ type: 'monitor-update', method: 'setScript', value }),
    setDebug: (value) => emit({ type: 'monitor-update', method: 'setDebug', value }),
    setEventScripts: (value) => emit({ type: 'monitor-update', method: 'setEventScripts', value }),
    setSession: (value) => emit({ type: 'monitor-update', method: 'setSession', value }),
    event: (value) => emit({ type: 'monitor-update', method: 'event', value }),
    /** Shows the bot's own sent message to viewers; a failure only means it is not shown. */
    echoChat(text) {
      try {
        mirror?.echoLocalChat?.(packWord(text));
      } catch {
        // The message was still sent; only the viewer's local echo is missing.
      }
    },
    connected: () => emit({ type: 'monitor-connected' }),
    setControl(writer) {
      control = typeof writer === 'function' ? writer : null;
    },
    setEventScriptControl(writer) {
      eventScriptControl = typeof writer === 'function' ? writer : null;
    },
    setScriptControl(writer) {
      scriptControl = typeof writer === 'function' ? writer : null;
    },
    /** Supplies the host's dev grant handler for this session; null ends it. */
    setGrantControl(writer) {
      grantControl = typeof writer === 'function' ? writer : null;
    },
    markDevGrant: () => emit({ type: 'monitor-update', method: 'markDevGrant', value: null }),
    record() {},
    /** Handles only typed monitor requests; the session still validates human intent. */
    async command(message) {
      if (!active || !message || typeof message !== 'object')
        throw new Error('MONITOR_UNAVAILABLE');
      if (message.type === 'human') {
        if (
          !control ||
          !Array.isArray(message.packets) ||
          message.packets.length < 1 ||
          message.packets.length > 20
        )
          throw new Error('INVALID_MONITOR_COMMAND');
        const packets = message.packets.map((packet) => {
          if (
            !packet ||
            !Number.isInteger(packet.opcode) ||
            packet.opcode < 0 ||
            packet.opcode > 255 ||
            !Array.isArray(packet.payload) ||
            packet.payload.length > 255 ||
            packet.payload.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 255)
          )
            throw new Error('INVALID_MONITOR_COMMAND');
          return { opcode: packet.opcode, payload: Uint8Array.from(packet.payload) };
        });
        return control(packets);
      }
      if (
        message.type === 'script' &&
        scriptControl &&
        (message.action === 'stop' ||
          (message.action === 'start' &&
            typeof message.name === 'string' &&
            message.name.length <= 100))
      )
        return scriptControl(message.action, message.name);
      if (
        message.type === 'eventScript' &&
        eventScriptControl &&
        (message.action === 'equip' || message.action === 'unequip') &&
        typeof message.name === 'string' &&
        message.name.length <= 100
      )
        return eventScriptControl(message.action, message.name);
      if (
        message.type === 'grant' &&
        grantControl &&
        typeof message.item === 'string' &&
        /^[a-z0-9_]{1,80}$/.test(message.item) &&
        Number.isSafeInteger(message.count) &&
        message.count >= 1 &&
        message.count <= 2147483647
      )
        return grantControl(message.item, message.count);
      throw new Error('INVALID_MONITOR_COMMAND');
    },
    /** Drops monitoring while leaving the worker session running. */
    async stop() {
      if (!active) return;
      active = false;
      replay?.close();
      control = null;
      scriptControl = null;
      eventScriptControl = null;
      grantControl = null;
    },
  };
  for (const name of updates)
    if (typeof attachment[name] !== 'function') throw new Error('INVALID_MONITOR_ATTACHMENT');
  return Object.freeze(attachment);
}
