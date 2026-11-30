import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { SocketTransport } from '../../../packages/headless-client/src/session/socket-transport.ts';
import { loadStaticAssets } from '../../../packages/headless-client/src/navigation/client-assets.ts';
import { buildCoveredCollisionGrid } from '../../../packages/headless-client/src/navigation/covered-collision-grid.ts';

const host = process.env.RUNEHIVE_EXPERIMENT_HOST ?? '127.0.0.1';
const x = Number(process.argv[2]);
const z = Number(process.argv[3]);
if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z)) throw new Error('INVALID_TILE');
const signal = AbortSignal.timeout(60000);
const python =
  'import bz2,sys\nd=bz2.BZ2Decompressor();x=d.decompress(sys.stdin.buffer.read(),max_length=int(sys.argv[1])+1)\nif not d.eof or d.unused_data: sys.exit(1)\nsys.stdout.buffer.write(x)';
const source = {
  async archive(name, checksum, signal) {
    const response = await fetch(`http://${host}:8888/${name}${checksum}`, { signal });
    if (!response.ok) throw new Error('ASSET_HTTP_FAILURE');
    return new Uint8Array(await response.arrayBuffer());
  },
  async mapFile(id, signal) {
    const transport = new SocketTransport(net.createConnection({ host, port: 43594 }));
    try {
      await transport.write(Uint8Array.from([15]), signal);
      await transport.readExactly(8, signal);
      await transport.write(Uint8Array.from([3, id >> 8, id & 255, 2]), signal);
      let output = null;
      let position = 0;
      while (output === null || position < output.length) {
        const header = await transport.readExactly(6, signal);
        const file = (header[1] << 8) | header[2];
        const size = (header[3] << 8) | header[4];
        if (
          header[0] !== 3 ||
          file !== id ||
          !size ||
          header[5] * 500 !== position ||
          (output && output.length !== size)
        )
          throw new Error('INVALID_ON_DEMAND_RESPONSE');
        output ??= new Uint8Array(size);
        const chunk = await transport.readExactly(Math.min(500, size - position), signal);
        output.set(chunk, position);
        position += chunk.length;
      }
      return output;
    } finally {
      transport.close();
    }
  },
  bzip(bytes, maximum) {
    const result = spawnSync('python3', ['-I', '-c', python, String(maximum)], {
      input: bytes,
      maxBuffer: maximum + 1,
      timeout: 5000,
    });
    if (result.status !== 0 || result.error) throw new Error('BZIP_DECOMPRESSION_FAILED');
    return new Uint8Array(result.stdout);
  },
};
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
