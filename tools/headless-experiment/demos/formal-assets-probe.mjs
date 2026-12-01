import { createClientAssetSource } from '../client-assets-source.mjs';
import { loadStaticAssets } from '../../../packages/headless-client/src/navigation/client-assets.ts';
import { buildCoveredCollisionGrid } from '../../../packages/headless-client/src/navigation/covered-collision-grid.ts';

const host = process.env.RUNEHIVE_EXPERIMENT_HOST ?? '127.0.0.1';
const x = Number(process.argv[2]);
const z = Number(process.argv[3]);
if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z)) throw new Error('INVALID_TILE');
const signal = AbortSignal.timeout(60000);
const source = createClientAssetSource(host);
const response = await fetch(`http://${host}:8888/crc`, { signal });
if (!response.ok) throw new Error('CRC_ENDPOINT_FAILURE');
const checksums = new Uint8Array(await response.arrayBuffer());
const assets = await loadStaticAssets(
  source,
  checksums,
  Math.floor(x / 64),
  Math.floor(z / 64),
  signal,
);
const grid = buildCoveredCollisionGrid(assets.regions, assets.definitions, 0);
console.log(
  JSON.stringify({
    outcome: 'static-assets-validated',
    regionCount: assets.regions.length,
    definitionCount: assets.definitions.size,
    maximumFootprint: assets.maximumFootprint,
    blockedTiles: grid.blocked.filter(Boolean).length,
    note: 'not a reconciled live scene',
  }),
);
