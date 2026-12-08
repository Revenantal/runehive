import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { SocketTransport } from '../../packages/headless-client/src/session/socket-transport.ts';

const python =
  'import bz2,sys\nd=bz2.BZ2Decompressor();x=d.decompress(sys.stdin.buffer.read(),max_length=int(sys.argv[1])+1)\nif not d.eof or d.unused_data: sys.exit(1)\nsys.stdout.buffer.write(x)';
const maxArchiveBytes = 8 * 1024 * 1024;

/** Reads an archive with a fixed memory bound even without a trustworthy content length. */
async function readArchive(response) {
  if (!response.body) throw new Error('ASSET_HTTP_FAILURE');
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxArchiveBytes)) {
    void response.body.cancel().catch(() => {});
    throw new Error('ASSET_ARCHIVE_TOO_LARGE');
  }
  const reader = response.body.getReader();
  const output = new Uint8Array(maxArchiveBytes);
  let used = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return output.slice(0, used);
      if (value.length > maxArchiveBytes - used) throw new Error('ASSET_ARCHIVE_TOO_LARGE');
      output.set(value, used);
      used += value.length;
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/** Supplies a host-owned cache transport and bounded standard-library bzip decoder. */
export function createClientAssetSource(host) {
  return {
    async archive(name, checksum, signal) {
      const response = await fetch(`http://${host}:8888/${name}${checksum}`, { signal });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw new Error('ASSET_HTTP_FAILURE');
      }
      return readArchive(response);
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
}
