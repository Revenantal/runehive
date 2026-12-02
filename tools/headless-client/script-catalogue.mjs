import { readFile } from 'node:fs/promises';

/**
 * The only scripts a viewer can choose: committed samples in `scripts/`, listed here by name.
 * Anything not in this list is refused, so there is no way to upload or point at other code.
 */
export const scriptNames = Object.freeze([
  'idle.mjs',
  'walk.mjs',
  'walk-loop.mjs',
  'tree.mjs',
  'harass-hans.mjs',
  'solve-box.mjs',
]);

/** Loads one sample script's code and its source text, or refuses an unknown name. */
export async function loadSampleScript(name) {
  if (typeof name !== 'string' || !scriptNames.includes(name)) throw new Error('UNKNOWN_SCRIPT');
  const url = new URL(`./scripts/${name}`, import.meta.url);
  const [module, source] = await Promise.all([import(url.href), readFile(url, 'utf8')]);
  if (typeof module.run !== 'function') throw new Error('INVALID_SCRIPT');
  return { run: module.run, source, url: url.href };
}
