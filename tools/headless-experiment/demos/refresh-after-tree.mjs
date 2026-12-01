import net from 'node:net';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createClientAssetSource } from '../client-assets-source.mjs';
import { openSession } from '../../../packages/headless-client/src/session/client-session.ts';
import { SocketTransport } from '../../../packages/headless-client/src/session/socket-transport.ts';
import { loadStaticAssets } from '../../../packages/headless-client/src/navigation/client-assets.ts';
import { replaySceneJournal } from '../../../packages/headless-client/src/navigation/scene-replay.ts';

const [config, map, tileX, tileZ] = process.argv.slice(2);
if (!config || !map || !Number.isSafeInteger(Number(tileX)) || !Number.isSafeInteger(Number(tileZ)))
  throw new Error('ASSET_DIRECTORIES_AND_TILE_REQUIRED');
const account = process.env.RUNEHIVE_EXPERIMENT_ACCOUNT;
const host = process.env.RUNEHIVE_EXPERIMENT_HOST ?? '127.0.0.1';
if (!account) throw new Error('ACCOUNT_REQUIRED');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Runs exactly one approved tree probe and returns only its bounded sanitized output. */
async function firstProbe() {
  return await new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['tools/headless-experiment/demos/tree-scene-change-probe.mjs', config, map, tileX, tileZ],
      { stdio: ['ignore', 'pipe', 'ignore'], signal: AbortSignal.timeout(45000) },
    );
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
      if (output.length > 4096) child.kill();
    });
    child.once('error', () => reject(new Error('TREE_PROBE_FAILED')));
    child.once('close', (code) => {
      if (code !== 0) {
        reject(new Error('TREE_PROBE_UNKNOWN'));
        return;
      }
      try {
        resolve(JSON.parse(output));
      } catch {
        reject(new Error('TREE_PROBE_INVALID_OUTPUT'));
      }
    });
  });
}
/** Converts a location shape into the client-visible scene layer. */
function layer(shape) {
  return shape < 4 ? 0 : shape < 9 ? 1 : shape < 22 ? 2 : 3;
}

let result = { outcome: 'unknown', reason: 'not-started' };
try {
  const first = await firstProbe();
  if (first.outcome !== 'replacement-observed' || !first.target || !first.replacement)
    throw new Error('CHANGE_NOT_OBSERVED');
  result = { outcome: 'unknown', reason: 'reconnect-not-completed', first };
  await sleep(35000);
  const deadline = AbortSignal.timeout(45000);
  const response = await fetch(`http://${host}:8888/crc`, { signal: deadline });
  if (!response.ok) throw new Error('CRC_ENDPOINT_FAILURE');
  const checksums = new Uint8Array(await response.arrayBuffer());
  const transport = new SocketTransport(net.createConnection({ host, port: 43594 }));
  const opened = await openSession(
    transport,
    { account, password: account, deviceId: 487030, checksums, clientSeed: randomBytes(8) },
    deadline,
  );
  if (opened.status !== 'accepted') {
    result.reason = `reconnect-${opened.status}`;
  } else {
    const session = opened.session;
    const keepalive = setInterval(() => {
      void session.keepAlive(AbortSignal.timeout(2000)).catch(() => session.close());
    }, 1000);
    try {
      await sleep(8000);
      const position = session.position();
      const target = first.target;
      const replacement = first.replacement;
      if (position.status !== 'known' || position.tile.level !== first.start.level)
        throw new Error('RECONNECT_POSITION_UNAVAILABLE');
      const regionX = Math.floor(target.x / 64);
      const regionZ = Math.floor(target.z / 64);
      const assets = await loadStaticAssets(
        createClientAssetSource(host),
        checksums,
        regionX,
        regionZ,
        deadline,
      );
      const journal = session.sceneJournal();
      if (journal.status !== 'available') throw new Error('RECONNECT_JOURNAL_UNAVAILABLE');
      const zone = {
        x: Math.floor(target.x / 8) * 8,
        z: Math.floor(target.z / 8) * 8,
        level: position.tile.level,
      };
      const baseline = assets.regions.flatMap((region) =>
        region.placements
          .filter((p) => p.level === zone.level)
          .map((p) => ({
            ...p,
            x: regionX * 64 + region.dx * 64 + p.x,
            z: regionZ * 64 + region.dz * 64 + p.z,
          }))
          .filter((p) => p.x >= zone.x && p.x < zone.x + 8 && p.z >= zone.z && p.z < zone.z + 8),
      );
      const replay = replaySceneJournal(journal, baseline, [zone]);
      let resetAt = -1;
      let changeAt = -1;
      let boundaryAt = -1;
      let observed = null;
      journal.events.forEach((event, index) => {
        if (
          event.kind === 'reset' &&
          event.zone.x === zone.x &&
          event.zone.z === zone.z &&
          event.zone.level === zone.level
        ) {
          resetAt = index;
          changeAt = -1;
          observed = null;
        }
        if (
          resetAt >= 0 &&
          event.kind === 'location' &&
          event.change.x === target.x &&
          event.change.z === target.z &&
          layer(event.change.shape) === layer(target.shape)
        ) {
          changeAt = index;
          observed = event.change;
        }
        if (event.kind === 'player-update-boundary') boundaryAt = index;
      });
      const projected =
        replay.status === 'candidate'
          ? replay.locations.filter(
              (loc) =>
                loc.x === target.x &&
                loc.z === target.z &&
                layer(loc.shape) === layer(target.shape),
            )
          : [];
      const matches =
        resetAt >= 0 &&
        changeAt > resetAt &&
        boundaryAt > changeAt &&
        observed?.id === replacement.id &&
        observed.shape === replacement.shape &&
        projected.length === 1 &&
        projected[0].id === replacement.id &&
        projected[0].shape === replacement.shape;
      result = {
        outcome: matches ? 'refresh-match-observed' : 'unknown',
        reason: matches ? 'matching-change-after-refresh' : 'refresh-evidence-insufficient',
        first,
        reconnectPosition: position,
        resetObserved: resetAt >= 0,
        changeObserved: observed,
        boundaryAfterChange: changeAt >= 0 && boundaryAt > changeAt,
        replayStatus: replay.status,
        projected,
      };
    } finally {
      clearInterval(keepalive);
      session.close();
    }
  }
} catch (error) {
  result.reason = error instanceof Error ? error.message : 'PROBE_FAILED';
}
console.log(JSON.stringify(result));
if (result.outcome !== 'refresh-match-observed') process.exitCode = 1;
