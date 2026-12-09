import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Requires a clean checkout at the configured webclient pin before importing its code. */
export function verifyPinnedClient() {
  const root = fileURLToPath(new URL('../../../../', import.meta.url));
  const checkout = fileURLToPath(new URL('../../../../lostcity/webclient/', import.meta.url));
  const manifest = JSON.parse(readFileSync(`${root}tools/lostcity-sources.json`, 'utf8'));
  const pin = manifest.components.find((component) => component.name === 'webclient')?.commit;
  const git = (...args) =>
    execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
  if (!pin || git('rev-parse', 'HEAD') !== pin || git('status', '--porcelain') !== '')
    throw new Error('PINNED_CLIENT_CHECKOUT_REQUIRED');
  return pin;
}
