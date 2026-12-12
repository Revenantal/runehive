import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  readScriptSource,
  validateScriptSource,
} from '../../tools/headless-client/script-validation.mjs';

const valid = '/** Does nothing. */\nexport async function run() {}\n';

test('validates formatted JavaScript with the project lint rules', async () => {
  assert.deepEqual(await validateScriptSource(valid), {
    ok: true,
    formatted: true,
    diagnostics: [],
  });
  const unformatted = await validateScriptSource(
    '/** Does nothing. */\nexport async function run( ){ }',
  );
  assert.equal(unformatted.ok, false);
  assert.equal(unformatted.formatted, false);
  const lint = await validateScriptSource(
    '/** Does nothing. */\nexport async function run() {\n  missing();\n}\n',
  );
  assert.equal(lint.ok, false);
  assert.ok(lint.diagnostics.some((item) => item.rule === 'no-undef'));
});

test('refuses lint/format bypass directives and missing entrypoints', async () => {
  for (const source of [
    '/* eslint-disable no-undef */\n/** Runs. */\nexport function run() { missing(); }\n',
    '// prettier-ignore\n/** Runs. */\nexport function run() {}\n',
    'export const run = 42;\n',
    'export const other = 1;\n',
    'const value = 42;\nexport { value as run };\n',
    "export { run } from './other.mjs';\n",
  ]) {
    const result = await validateScriptSource(source);
    assert.equal(result.ok, false);
    assert.ok(result.diagnostics.some((item) => item.rule === 'runehive/script-shape'));
  }
});

test('accepts a locally declared function exported under the run name', async () => {
  const result = await validateScriptSource(
    '/** Runs. */\nfunction entry() {}\n\nexport { entry as run };\n',
  );
  assert.deepEqual(result, { ok: true, formatted: true, diagnostics: [] });
});

test('deploy refuses without reading or executing a supplied script', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-script-deploy-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'script.mjs');
  const marker = path.join(directory, 'executed');
  await writeFile(
    file,
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'bad');\n`,
  );
  for (const args of [['deploy'], ['deploy', file], ['deploy', path.join(directory, 'missing')]]) {
    assert.throws(
      () =>
        execFileSync(process.execPath, ['tools/runehive.mjs', 'script', ...args], {
          encoding: 'utf8',
          stdio: 'pipe',
        }),
      (error) => error.status === 1 && /deployment is disabled/.test(error.stderr),
    );
  }
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
});

test(
  'reading a FIFO is refused without waiting for a writer',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-script-fifo-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const fifo = path.join(directory, 'fifo');
    execFileSync('mkfifo', [fifo]);
    await assert.rejects(readScriptSource(fifo), { message: 'SCRIPT_FILE_INVALID_OR_TOO_LARGE' });
  },
);

test('rejects oversized and malformed UTF-8 input', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-script-validation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'script.mjs');
  await writeFile(file, Buffer.alloc(65537));
  await assert.rejects(readScriptSource(file), { message: 'SCRIPT_FILE_INVALID_OR_TOO_LARGE' });
  await writeFile(file, Buffer.from([0xff]));
  await assert.rejects(readScriptSource(file));
  assert.equal((await validateScriptSource('é'.repeat(32769))).ok, false);
});

test('CLI parses source without executing it or loading the source directory configuration', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-script-validation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const marker = path.join(directory, 'executed');
  const file = path.join(directory, 'script.mjs');
  await writeFile(
    path.join(directory, 'eslint.config.mjs'),
    `throw new Error('SHOULD_NOT_LOAD');\n`,
  );
  await writeFile(
    file,
    `import { writeFileSync } from 'node:fs';\n\n/** Runs. */\nexport async function run() {\n  writeFileSync('${marker}', 'bad');\n}\n`,
  );
  const output = execFileSync(
    process.execPath,
    ['tools/runehive.mjs', 'script', 'validate', file],
    { encoding: 'utf8' },
  );
  assert.match(output, /not a security sandbox/);
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
});

test('format command prints canonical source without modifying the file', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-script-format-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'script.mjs');
  const source = '/** Does nothing. */\nexport async function run( ){ }';
  await writeFile(file, source);
  const formatted = execFileSync(
    process.execPath,
    ['tools/runehive.mjs', 'script', 'format', file],
    { encoding: 'utf8' },
  );
  assert.equal(formatted, valid);
  assert.equal(await readFile(file, 'utf8'), source);
});

test('all committed active and event samples pass the same validator', async () => {
  const { scriptNames } = await import('../../tools/headless-client/script-catalogue.mjs');
  const { eventScriptNames } =
    await import('../../tools/headless-client/event-script-catalogue.mjs');
  for (const [directory, names] of [
    ['scripts', scriptNames],
    ['event-scripts', eventScriptNames],
  ]) {
    for (const name of names) {
      const file = path.join('tools/headless-client', directory, name);
      const result = await validateScriptSource(await readScriptSource(file));
      assert.equal(result.ok, true, `${name}: ${JSON.stringify(result)}`);
    }
  }
});
