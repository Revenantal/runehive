import { ClientArchive } from '../navigation/client-archive.ts';
import type { ClientAssetSource } from '../navigation/client-assets.ts';

/** Loads a single host-only UI archive using the pinned client's checksum table. */
export async function loadUiArchive(
  source: ClientAssetSource,
  checksums: Uint8Array,
  name: 'title' | 'media',
  signal: AbortSignal,
): Promise<ClientArchive> {
  if (!(checksums instanceof Uint8Array) || checksums.length !== 40)
    throw new Error('INVALID_UI_CHECKSUMS');
  if (name !== 'title' && name !== 'media') throw new Error('INVALID_UI_ARCHIVE');
  if (signal.aborted) throw new Error('ASSET_LOAD_ABORTED');
  const view = new DataView(checksums.buffer, checksums.byteOffset, checksums.byteLength);
  let calculated = 1234;
  for (let i = 0; i < 9; i++) calculated = ((calculated << 1) + view.getInt32(i * 4)) | 0;
  if (view.getInt32(32) === 0 || view.getInt32(36) !== calculated)
    throw new Error('INVALID_UI_CHECKSUMS');
  const offset = name === 'title' ? 4 : 16;
  const crc = view.getUint32(offset);
  const bytes = await source.archive(name, crc | 0, signal);
  if (signal.aborted) throw new Error('ASSET_LOAD_ABORTED');
  return new ClientArchive(bytes, crc, source.bzip);
}
