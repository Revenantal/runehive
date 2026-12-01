import net from 'node:net';
import { createRendererHandler, musicAssets } from './renderer-http.mjs';

/** Serves pinned browser-client resources and replay from the existing player session. */
export function createViewerResources({ mirror, gameHost, onAssetError = () => {} }) {
  const host = net.isIP(gameHost) === 6 ? `[${gameHost}]` : gameHost;
  /** Fetches a bounded, ordinary client asset from the configured game host. */
  async function fetchAsset(path) {
    const response = await fetch(`http://${host}:8888${path}`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok || !response.body) throw new Error('RENDERER_ASSET_UNAVAILABLE');
    const chunks = [];
    let total = 0;
    for await (const chunk of response.body) {
      total += chunk.length;
      if (total > 32 * 1024 * 1024) throw new Error('RENDERER_ASSET_TOO_LARGE');
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  const handle = createRendererHandler({
    mirror,
    gameHost,
    fetchAsset,
    onAssetError,
    maxPacketViewers: 16,
    viewerMode: true,
  });
  /** Checks only exact routes used by the viewer; the monitor handles everything else. */
  function accepts(url) {
    if (typeof url !== 'string') return false;
    const path = url.split('?')[0];
    return (
      [
        '/viewer',
        '/packets',
        '/replay-info',
        '/renderer-bootstrap.mjs',
        '/mirror-socket.mjs',
        '/viewer-synchronization.mjs',
        '/crc',
        '/client/client.js',
        '/client/ondemandworker.js',
        ...Object.keys(musicAssets),
      ].includes(path) ||
      /^\/(title|config|interface|media|textures|wordenc|sounds|versionlist)-?\d+$/.test(path)
    );
  }
  return Object.freeze({ accepts, handle });
}
