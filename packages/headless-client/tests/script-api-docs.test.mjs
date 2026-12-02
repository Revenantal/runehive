import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { labelledPlayer } from '../../../tools/headless-client/labelled-player.mjs';
import { monitorPlayer } from '../../../tools/headless-client/monitor-player.mjs';

const sourceUrl = new URL('../src/index.ts', import.meta.url);
const docsUrl = new URL('../docs/api/', import.meta.url);

test('all script-facing player capabilities are indexed and described in the API docs', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  const player = source.match(/export type PlayerView = Readonly<\{\n([\s\S]*?)\n\}>;/);
  assert.ok(player, 'update documentation coverage when the PlayerView declaration changes');
  const names = [...player[1].matchAll(/^ {2}(\w+)(?:\??:|\??\()/gm)].map(([, name]) => name);
  assert.ok(names.includes('position'), 'PlayerView capabilities must remain discoverable');

  // Enable every currently declared capability so conditional host wrappers add their helpers.
  const stub = Object.fromEntries(names.map((name) => [name, () => {}]));
  const monitored = monitorPlayer(stub, () => {});
  const augmented = labelledPlayer(monitored, {});
  const capabilities = new Set([...names, ...Object.keys(monitored), ...Object.keys(augmented)]);
  const index = await readFile(new URL('README.md', docsUrl), 'utf8');
  const links = new Map(
    [
      ...index.matchAll(
        /\[`(?:session\.)?player\.(\w+)(?:\([^`]*\))?`\]\(([^)#]+\.md)(?:#[^)]*)?\)/g,
      ),
    ].map(([, name, path]) => [name, path]),
  );
  for (const name of capabilities) {
    assert.ok(links.has(name), `script capability player.${name} is missing from the API index`);
    const contract = await readFile(new URL(links.get(name), docsUrl), 'utf8');
    assert.ok(
      contract.includes(name),
      `API page for player.${name} does not mention the capability`,
    );
  }
});
