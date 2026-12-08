import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { eventScriptNames, loadEventScript } from './event-script-catalogue.mjs';
import { runSealedScript } from '../script-wall/wall.mjs';

/**
 * Loads a fixed committed event script whose handler runs only inside the sealed wall. The
 * declared metadata is read from the committed file by the worker; the handler is never called
 * there. Generated event scripts would need their metadata read inside the wall too.
 */
export async function loadSealedEventScript(
  name,
  execute = runSealedScript,
  load = loadEventScript,
) {
  if (typeof name !== 'string' || !eventScriptNames.includes(name))
    throw new Error('UNKNOWN_PASSIVE');
  const url = new URL(`./event-scripts/${name}`, import.meta.url);
  const loaded = await load(name);
  const source = await readFile(url, 'utf8');
  return {
    ...loaded,
    source,
    async run(player, signal, event) {
      const result = await execute({ scriptPath: fileURLToPath(url), player, signal, event });
      if (result.status === 'cancelled' && signal.aborted) return;
      if (result.status !== 'finished') throw new Error('SEALED_SCRIPT_FAILED');
      return result.value;
    },
  };
}
