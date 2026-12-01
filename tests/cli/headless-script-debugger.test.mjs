import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createScriptDebugger } from '../../tools/headless-client/script-debugger.mjs';
import { loadSampleScript } from '../../tools/headless-client/script-catalogue.mjs';

test('debugger follows an awaited sample call and captures bounded position locals', async () => {
  const sample = await loadSampleScript('walk-loop.mjs');
  const snapshots = [];
  const debuggerSession = await createScriptDebugger({
    ...sample,
    onSnapshot: (value) => snapshots.push(value),
  });
  const abort = new AbortController();
  let finishWalk;
  const position = { status: 'known', tile: { x: 10, z: 20, level: 0 } };
  const done = sample.run(
    {
      position: () => position,
      walkTo: () =>
        new Promise((resolve) => {
          finishWalk = resolve;
        }),
    },
    abort.signal,
  );
  await new Promise((resolve) => setTimeout(resolve, 180));
  const last = snapshots.at(-1);
  assert.equal(
    sample.source.split('\n')[last.line - 1].trim().startsWith('await player.walkTo('),
    true,
  );
  assert.deepEqual(last.locals.start, position);
  assert.deepEqual(last.locals.forward, { x: 10, z: 22, level: 0 });
  assert.equal('player' in last.locals, false);
  abort.abort();
  finishWalk({ status: 'unknown' });
  await done;
  debuggerSession.close();
});

test('debugger refuses a displayed source that differs from the executable module', async () => {
  const sample = await loadSampleScript('idle.mjs');
  assert.equal(await readFile(new URL(sample.url), 'utf8'), sample.source);
  await assert.rejects(
    createScriptDebugger({ ...sample, source: `${sample.source}\n`, onSnapshot() {} }),
    /DEBUG_SOURCE_MISMATCH/,
  );
});
