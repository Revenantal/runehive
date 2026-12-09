import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const source = fileURLToPath(new URL('../../../../lostcity/webclient/src/', import.meta.url));

/** Resolves the pinned client's own import aliases to its unmodified checkout. */
export function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('#/')) {
    const js = `${source}${specifier.slice(2)}`;
    const ts = js.replace(/\.js$/, '.ts');
    return { url: pathToFileURL(existsSync(ts) ? ts : js).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
