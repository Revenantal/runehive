import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const moduleUrl = new URL('../../tools/headless-client/bot-command.mjs', import.meta.url).href;

test('bot loads optional .env and exported variables take precedence', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'runehive-env-'));
  try {
    const script = `import { loadBotEnvironment } from ${JSON.stringify(moduleUrl)}; loadBotEnvironment(); console.log(JSON.stringify([process.env.RUNEHIVE_EXPERIMENT_ACCOUNT, process.env.RUNEHIVE_EXPERIMENT_HOST]));`;
    const env = { ...process.env, RUNEHIVE_EXPERIMENT_HOST: 'exported-host' };
    delete env.RUNEHIVE_EXPERIMENT_ACCOUNT;
    writeFileSync(
      join(cwd, '.env'),
      'RUNEHIVE_EXPERIMENT_ACCOUNT=fixture\nRUNEHIVE_EXPERIMENT_HOST=file-host\n',
    );
    let result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd,
      env,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), ['fixture', 'exported-host']);
    rmSync(join(cwd, '.env'));
    result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd,
      env,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), [null, 'exported-host']);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
