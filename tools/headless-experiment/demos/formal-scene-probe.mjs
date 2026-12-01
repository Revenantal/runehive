import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { createClientAssetSource } from '../client-assets-source.mjs';
import { openSession } from '../../../packages/headless-client/src/session/client-session.ts';
import { SocketTransport } from '../../../packages/headless-client/src/session/socket-transport.ts';
import { loadStaticAssets } from '../../../packages/headless-client/src/navigation/client-assets.ts';
import { buildCandidateScene } from '../../../packages/headless-client/src/navigation/candidate-scene.ts';

const host = process.env.RUNEHIVE_EXPERIMENT_HOST ?? '127.0.0.1';
const account = process.env.RUNEHIVE_EXPERIMENT_ACCOUNT;
if (!account) throw new Error('ACCOUNT_REQUIRED');
const deadline = AbortSignal.timeout(60000);
const response = await fetch(`http://${host}:8888/crc`, { signal: deadline });
if (!response.ok) throw new Error('CRC_ENDPOINT_FAILURE');
const checksums = new Uint8Array(await response.arrayBuffer());
const transport = new SocketTransport(net.createConnection({ host, port: 43594 }));
const opened = await openSession(
  transport,
  { account, password: account, deviceId: 487029, checksums, clientSeed: randomBytes(8) },
  deadline,
);
if (opened.status !== 'accepted') {
  console.log(JSON.stringify({ outcome: 'unknown', reason: opened.status }));
  process.exitCode = 1;
} else {
  const { session } = opened;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const keepalive = setInterval(() => {
    void session.keepAlive(AbortSignal.timeout(2000)).catch(() => session.close());
  }, 1000);
  try {
    await sleep(8000);
    const position = session.position();
    if (position.status !== 'known') throw new Error('POSITION_UNAVAILABLE');
    const regionX = Math.floor(position.tile.x / 64);
    const regionZ = Math.floor(position.tile.z / 64);
    const assets = await loadStaticAssets(
      createClientAssetSource(host),
      checksums,
      regionX,
      regionZ,
      deadline,
    );
    const current = session.position();
    const journal = session.sceneJournal();
    if (
      current.status !== 'known' ||
      current.tile.x !== position.tile.x ||
      current.tile.z !== position.tile.z ||
      current.tile.level !== position.tile.level
    )
      throw new Error('POSITION_CHANGED');
    const candidate = buildCandidateScene(
      assets,
      journal,
      { x: regionX * 64, z: regionZ * 64 },
      position.tile.level,
    );
    const eventCounts =
      journal.status === 'available'
        ? {
            resets: journal.events.filter((event) => event.kind === 'reset').length,
            changes: journal.events.filter((event) => event.kind === 'location').length,
            boundaries: journal.events.filter((event) => event.kind === 'player-update-boundary')
              .length,
          }
        : null;
    console.log(
      JSON.stringify({
        outcome: candidate.status,
        reason: candidate.status === 'unknown' ? candidate.reason : null,
        position,
        journal: journal.status,
        eventCounts,
        zones: candidate.status === 'candidate' ? candidate.zones : null,
        unmaskedTiles:
          candidate.status === 'candidate'
            ? candidate.grid.blocked.filter((blocked) => !blocked).length
            : null,
        note: 'candidate only; no movement authorization',
      }),
    );
    if (candidate.status !== 'candidate') process.exitCode = 1;
  } catch (error) {
    console.log(
      JSON.stringify({
        outcome: 'unknown',
        reason: error instanceof Error ? error.message : 'PROBE_FAILED',
      }),
    );
    process.exitCode = 1;
  } finally {
    clearInterval(keepalive);
    session.close();
  }
}
