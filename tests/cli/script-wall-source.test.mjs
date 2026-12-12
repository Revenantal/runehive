import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import {
  formatScriptSource,
  readScriptSource,
} from '../../tools/headless-client/script-validation.mjs';
import { sendSource } from '../../tools/script-wall/source-pipe.mjs';
import { runValidatedSealedScript, wallSupported } from '../../tools/script-wall/wall.mjs';

async function sourceFile(t, source) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-source-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'script.mjs');
  await writeFile(file, source);
  return file;
}

test('invalid source is refused before accessing the player or dispatching', async (t) => {
  const file = await sourceFile(t, 'not valid source');
  let accessed = false;
  const player = new Proxy(
    {},
    {
      get() {
        accessed = true;
      },
    },
  );
  await assert.rejects(
    runValidatedSealedScript({ scriptPath: file, player }),
    /SCRIPT_VALIDATION_FAILED/,
  );
  assert.equal(accessed, false);
});

test('reading preserves UTF-8 BOM bytes for validation and transport', async (t) => {
  const bytes = Buffer.from('\ufeff/** Runs. */\nexport function run() {}\n');
  const file = await sourceFile(t, bytes);
  assert.deepEqual(Buffer.from(await readScriptSource(file), 'utf8'), bytes);
});

test('source pipe failure is reported and the stream closes', async () => {
  let failures = 0;
  const pipe = new Writable({
    write(_chunk, _encoding, callback) {
      callback(new Error('broken'));
    },
  });
  const closed = new Promise((resolve) => pipe.once('close', resolve));
  sendSource(pipe, Buffer.from('source'), () => failures++);
  await closed;
  assert.equal(failures, 1);
  assert.equal(pipe.destroyed, true);
});

test('premature source pipe closure fails exactly once', async () => {
  let failures = 0;
  const pipe = new Writable({ write() {} });
  const closed = new Promise((resolve) => pipe.once('close', resolve));
  sendSource(pipe, Buffer.from('source'), () => failures++);
  pipe.destroy();
  await closed;
  assert.equal(failures, 1);
});

test(
  'the real wall receives the validated snapshot despite source replacement',
  { skip: !wallSupported().ok },
  async (t) => {
    const original = await formatScriptSource(`import { readFileSync } from 'node:fs';
/** Runs the script. */
export async function run(player) { await player.say(readFileSync('/wall/script.mjs', 'utf8')); }`);
    const replacement = await formatScriptSource(`/** Runs the script. */
export async function run(player) { await player.say('replacement'); }`);
    const file = await sourceFile(t, original);
    const calls = [];
    const player = {
      get say() {
        writeFileSync(file, replacement);
        return async (value) => {
          calls.push(value);
          return { status: 'completed' };
        };
      },
    };
    assert.deepEqual(await runValidatedSealedScript({ scriptPath: file, player }), {
      status: 'finished',
      reason: 'completed',
    });
    assert.deepEqual(calls, [original]);
  },
);

test('already aborted admission does not inspect the source path or player', async () => {
  const controller = new AbortController();
  controller.abort();
  const options = {
    signal: controller.signal,
    get scriptPath() {
      throw new Error('source accessed');
    },
    get player() {
      throw new Error('player accessed');
    },
  };
  assert.deepEqual(await runValidatedSealedScript(options), {
    status: 'cancelled',
    reason: 'cancelled',
  });
});

test('admission validates source as data without executing it', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-admission-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const marker = path.join(directory, 'executed');
  const source = await formatScriptSource(`import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(marker)}, 'executed');
/** Runs. */
export function run() {}`);
  const file = path.join(directory, 'script.mjs');
  await writeFile(file, source);
  const { admitScript } = await import('../../tools/script-wall/admission.mjs');
  assert.deepEqual(await admitScript(file), Buffer.from(source));
  const { access } = await import('node:fs/promises');
  await assert.rejects(access(marker), { code: 'ENOENT' });
});
