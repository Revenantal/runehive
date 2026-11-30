import { login } from '../login.mjs';
import { createInitialState } from '../initial-state.mjs';
import { createZoneObserver } from '../zone-observer.mjs';
import { LOGOUT_BUTTON_COMPONENT } from '../logout.mjs';

// Read-only experiment: count ordered refresh and location events before subsequent player updates.
// A later player update is a candidate protocol boundary, not proof of a complete safe scene.
const [xText, zText] = process.argv.slice(2);
const target = { x: Number(xText), z: Number(zText) };
if (!Number.isSafeInteger(target.x) || !Number.isSafeInteger(target.z))
  throw new Error('INVALID_TARGET');
const state = createInitialState();
let observer = null;
let broken = false;
let rebuilds = 0;
let resets = 0;
let locationEvents = 0;
let targetResets = 0;
let targetLocations = 0;
let awaitingBoundary = false;
let refreshBoundaries = 0;
let targetAwaitingBoundary = false;
let targetBoundaries = 0;
const client = await login({
  account: process.env.RUNEHIVE_EXPERIMENT_ACCOUNT,
  host: process.env.RUNEHIVE_EXPERIMENT_HOST ?? '127.0.0.1',
  deviceId: 487026,
  onPacket(packet) {
    if (packet.broken) {
      broken = true;
      return;
    }
    try {
      state.apply(packet);
      if (packet.name === 'REBUILD_NORMAL') {
        rebuilds++;
        awaitingBoundary = false;
        targetAwaitingBoundary = false;
        observer = createZoneObserver({ ...state.state.region, level: 0 });
      }
      if (state.state.position && state.state.position.level !== 0) broken = true;
      if (packet.name === 'PLAYER_INFO') {
        if (awaitingBoundary) {
          refreshBoundaries++;
          awaitingBoundary = false;
        }
        if (targetAwaitingBoundary) {
          targetBoundaries++;
          targetAwaitingBoundary = false;
        }
      }
      if (!observer) return;
      for (const event of observer.apply(packet)) {
        if (event.kind === 'zone-reset') {
          resets++;
          awaitingBoundary = true;
          if (
            event.x <= target.x &&
            target.x < event.x + 8 &&
            event.z <= target.z &&
            target.z < event.z + 8
          ) {
            targetResets++;
            targetAwaitingBoundary = true;
          }
        } else if (
          event.kind === 'add-change' ||
          event.kind === 'remove' ||
          event.kind === 'unknown-timed-location-change'
        ) {
          locationEvents++;
          if (event.x === target.x && event.z === target.z) targetLocations++;
        }
      }
    } catch {
      broken = true;
    }
  },
});
if (client.kind !== 'accepted' || client.staffLevel !== 0) {
  client.socket?.destroy();
  throw new Error('ORDINARY_LOGIN_UNAVAILABLE');
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const keepalive = setInterval(() => {
  if (!client.socket.destroyed) client.sendKeepalive();
}, 1000);
try {
  await sleep(8000);
  console.log(
    JSON.stringify({
      position: state.state.position,
      rebuilds,
      resets,
      locationEvents,
      targetResets,
      targetLocations,
      refreshBoundaries,
      targetBoundaries,
      broken,
    }),
  );
  if (broken || rebuilds !== 1 || !targetResets || !targetBoundaries) process.exitCode = 1;
} finally {
  clearInterval(keepalive);
  if (!client.socket.destroyed) {
    client.sendButton(LOGOUT_BUTTON_COMPONENT);
    await Promise.race([
      new Promise((resolve) => client.socket.once('close', resolve)),
      sleep(3000),
    ]);
    client.socket.destroy();
  }
}
