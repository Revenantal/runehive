import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { scriptNames } from './script-catalogue.mjs';
import { runSealedScript } from '../script-wall/wall.mjs';

/** Loads only a fixed committed sample without importing its code in the worker. */
export async function loadSealedSampleScript(name, execute = runSealedScript) {
  if (typeof name !== 'string' || !scriptNames.includes(name)) throw new Error('UNKNOWN_SCRIPT');
  const url = new URL(`./scripts/${name}`, import.meta.url);
  const source = await readFile(url, 'utf8');
  return {
    source,
    url: url.href,
    async run(player, signal) {
      const result = await execute({ scriptPath: fileURLToPath(url), player, signal });
      if (result.status === 'cancelled' && signal.aborted) return;
      if (result.status !== 'finished') throw new Error('SEALED_SCRIPT_FAILED');
      return result.value;
    },
  };
}
