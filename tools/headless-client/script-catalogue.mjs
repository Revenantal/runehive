import { readFile } from 'node:fs/promises';

/**
 * The only scripts a viewer can choose: committed samples in `scripts/<category>/`, listed here
 * by `category/file.mjs`. Anything not in this list is refused, so there is no way to upload or
 * point at other code. The picker groups names by their folder.
 */
export const scriptNames = Object.freeze([
  'general/idle.mjs',
  'general/run-probe.mjs',
  'general/bank-row-probe.mjs',
  'general/withdraw-x-probe.mjs',
  'general/open-bank.mjs',
  'general/debug-bank-fill.mjs',
  'navigation/walk.mjs',
  'navigation/walk-loop.mjs',
  'navigation/cross-region.mjs',
  'navigation/local-probe.mjs',
  'navigation/zone-probe.mjs',
  'navigation/return-to-lumbridge.mjs',
  'chat/send.mjs',
  'chat/reply.mjs',
  'chat/call-out.mjs',
  'skilling/tree.mjs',
  'skilling/makeArrowshafts.mjs',
  'skilling/fletch-and-bank.mjs',
  'items/drop-and-take.mjs',
  'items/greedy-looter.mjs',
  'dialogue/harass-hans.mjs',
  'random-events/strange-box.mjs',
]);

/** The script a new bot starts with. */
export const defaultScript = 'general/idle.mjs';

/** Loads one sample script's code and its source text, or refuses an unknown name. */
export async function loadSampleScript(name) {
  if (typeof name !== 'string' || !scriptNames.includes(name)) throw new Error('UNKNOWN_SCRIPT');
  const url = new URL(`./scripts/${name}`, import.meta.url);
  const [module, source] = await Promise.all([import(url.href), readFile(url, 'utf8')]);
  if (typeof module.run !== 'function') throw new Error('INVALID_SCRIPT');
  return { run: module.run, source, url: url.href };
}
