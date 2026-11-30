import { readFileSync } from 'node:fs';
import { login } from '../login.mjs';
import { createInitialState } from '../initial-state.mjs';
import { createInventoryObserver } from '../inventory-observer.mjs';
import { createZoneObserver } from '../zone-observer.mjs';
import { decodeLocations } from '../locations.mjs';
import { decodeLocationDefinition } from '../location-definitions.mjs';
import { decodeInterfaces } from '../interface-components.mjs';
import { LOGOUT_BUTTON_COMPONENT } from '../logout.mjs';

const [configDir, mapDir, tileX, tileZ] = process.argv.slice(2);
const assetX = Number(tileX);
const assetZ = Number(tileZ);
if (!configDir || !mapDir || !Number.isSafeInteger(assetX) || !Number.isSafeInteger(assetZ))
  throw new Error('ASSET_DIRECTORIES_AND_TILE_REQUIRED');
const components = decodeInterfaces(readFileSync(`${configDir}/interface.dat`));
const locationIndex = readFileSync(`${configDir}/loc.idx`);
const locationData = readFileSync(`${configDir}/loc.dat`);
const placed = decodeLocations(readFileSync(`${mapDir}/region.bin`));
const inventories = createInventoryObserver({
  capacity: (id) => {
    const item = components.get(id);
    return item?.type === 2 ? item.width * item.height : null;
  },
});
const state = createInitialState();
const events = [];
const refreshed = new Set();
const key = (x, z, layer) => `${x}:${z}:${layer}`;
const layer = (shape) => (shape < 4 ? 0 : shape < 9 ? 1 : shape < 22 ? 2 : 3);
const zoneKey = (x, z) => `${Math.floor(x / 8) * 8}:${Math.floor(z / 8) * 8}`;
let zone = null;
let broken = false;
let awaitingBoundary = true;
let requested = false;
let target = null;
let start = null;
let replacement = null;
let moved = false;
let messageCount = 0;
let inventoryChanges = 0;
let skillUpdates = 0;
let rebuilds = 0;
const client = await login({
  account: process.env.RUNEHIVE_EXPERIMENT_ACCOUNT,
  host: process.env.RUNEHIVE_EXPERIMENT_HOST ?? '127.0.0.1',
  deviceId: 487028,
  onPacket(packet) {
    if (packet.broken) {
      broken = true;
      return;
    }
    try {
      state.apply(packet);
      if (packet.name === 'REBUILD_NORMAL') {
        if (requested) broken = true;
        rebuilds++;
        zone = createZoneObserver({ ...state.state.region, level: 0 });
        events.length = 0;
        refreshed.clear();
        awaitingBoundary = true;
      }
      const position = state.state.position;
      if (position && position.level !== 0) broken = true;
      if (
        requested &&
        position &&
        (position.x !== start.x || position.z !== start.z || position.level !== start.level)
      )
        moved = true;
      if (packet.name === 'PLAYER_INFO') awaitingBoundary = false;
      const inventoryEvent = inventories.apply(packet);
      if (requested && inventoryEvent) inventoryChanges++;
      if (requested && packet.name === 'MESSAGE_GAME') messageCount++;
      if (requested && packet.name === 'UPDATE_STAT') skillUpdates++;
      if (!zone) return;
      for (const event of zone.apply(packet)) {
        if (event.kind === 'rebuild-required') continue;
        if (event.kind === 'unknown-timed-location-change') {
          broken = true;
          continue;
        }
        if (event.kind === 'zone-reset') refreshed.add(`${event.x}:${event.z}`);
        if (event.kind === 'zone-reset' || event.kind === 'add-change' || event.kind === 'remove') {
          awaitingBoundary = true;
          if (events.length >= 10000) {
            broken = true;
            continue;
          }
          events.push(event);
        }
        if (
          requested &&
          event.kind === 'add-change' &&
          event.x === target.x &&
          event.z === target.z &&
          layer(event.shape) === layer(target.shape) &&
          event.id !== target.id
        )
          replacement = { id: event.id, shape: event.shape, rotation: event.rotation };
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
const result = { outcome: 'unknown', reason: 'preconditions-unavailable' };
try {
  await sleep(6000);
  start = state.state.position;
  if (broken || client.socket.destroyed || !start || !zone || awaitingBoundary || rebuilds !== 1)
    throw new Error('OBSERVATION_UNAVAILABLE');
  const bags = inventories.components().filter((id) => {
    const component = components.get(id);
    return (
      component?.type === 2 &&
      component.objectOptions &&
      component.options.filter(Boolean).length === 0
    );
  });
  if (bags.length !== 1) throw new Error('BACKPACK_UNAVAILABLE');
  const slots = inventories.get(bags[0]);
  const freeSlots = slots?.filter((slot) => slot.item === null).length ?? 0;
  if (!freeSlots) throw new Error('NO_FREE_SLOT');
  const baseX = Math.floor(start.x / 64) * 64;
  const baseZ = Math.floor(start.z / 64) * 64;
  if (baseX !== Math.floor(assetX / 64) * 64 || baseZ !== Math.floor(assetZ / 64) * 64)
    throw new Error('ASSET_REGION_MISMATCH');
  const original = new Map();
  for (const p of placed) {
    if (p.level !== start.level || p.shape > 22) continue;
    const loc = { ...p, x: baseX + p.x, z: baseZ + p.z };
    const id = key(loc.x, loc.z, layer(loc.shape));
    if (original.has(id)) original.set(id, null);
    else original.set(id, loc);
  }
  const current = new Map(original);
  for (const event of events) {
    if (event.kind === 'zone-reset') {
      for (const [id, loc] of current)
        if (loc && zoneKey(loc.x, loc.z) === `${event.x}:${event.z}`) current.delete(id);
      for (const [id, loc] of original)
        if (loc && zoneKey(loc.x, loc.z) === `${event.x}:${event.z}`) current.set(id, loc);
    } else {
      const id = key(event.x, event.z, layer(event.shape));
      if (event.kind === 'remove') current.delete(id);
      else current.set(id, event);
    }
  }
  const candidates = [];
  for (const loc of current.values()) {
    if (
      !loc ||
      Math.abs(loc.x - start.x) + Math.abs(loc.z - start.z) !== 1 ||
      !refreshed.has(zoneKey(loc.x, loc.z))
    )
      continue;
    const definition = decodeLocationDefinition(locationIndex, locationData, loc.id, {
      includeText: true,
    });
    const option = definition.options.indexOf('Chop down');
    if (definition.name === 'Tree' && option >= 0)
      candidates.push({ x: loc.x, z: loc.z, id: loc.id, shape: loc.shape, option: option + 1 });
  }
  if (candidates.length !== 1) throw new Error('ADJACENT_TREE_NOT_UNAMBIGUOUS');
  target = candidates[0];
  if (broken || awaitingBoundary || client.socket.destroyed) throw new Error('SCENE_CHANGED');
  requested = true;
  client.sendLocationOption({ x: target.x, z: target.z, id: target.id, option: target.option });
  const deadline = performance.now() + 25000;
  while (
    !broken &&
    !moved &&
    !replacement &&
    !client.socket.destroyed &&
    performance.now() < deadline
  )
    await sleep(100);
  result.reason = broken
    ? 'observation-invalid'
    : moved
      ? 'position-changed'
      : replacement
        ? 'target-replacement-observed'
        : 'deadline-or-disconnect';
  result.outcome = replacement && !broken && !moved ? 'replacement-observed' : 'unknown';
  result.start = start;
  result.target = target;
  result.freeSlots = freeSlots;
  result.replacement = replacement;
  result.positionChanged = moved;
  result.messageCount = messageCount;
  result.inventoryUpdates = inventoryChanges;
  result.skillUpdates = skillUpdates;
} catch (error) {
  result.reason = error instanceof Error ? error.message : 'EXPERIMENT_FAILED';
} finally {
  clearInterval(keepalive);
  if (!client.socket.destroyed && !requested) {
    client.sendButton(LOGOUT_BUTTON_COMPONENT);
    await Promise.race([
      new Promise((resolve) => client.socket.once('close', resolve)),
      sleep(3000),
    ]);
  }
  client.socket.destroy();
  console.log(JSON.stringify(result));
  if (result.outcome !== 'replacement-observed') process.exitCode = 1;
}
