import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { formatScriptSource } from '../../tools/headless-client/script-validation.mjs';
import {
  runValidatedSealedScript,
  wallSelfCheck,
  wallSupported,
} from '../../tools/script-wall/wall.mjs';

test(
  'cancellation during a shared self-check returns promptly without stopping it',
  { skip: !wallSupported().ok },
  async (t) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'rh-wall-cancel-check-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const file = path.join(directory, 'script.mjs');
    await writeFile(file, await formatScriptSource('/** Runs. */\nexport function run() {}'));
    const originalSpawn = childProcess.spawn;
    let probe;
    let probeStarted;
    const started = new Promise((resolve) => {
      probeStarted = resolve;
    });
    let kills = 0;
    childProcess.spawn = (command, args, options) => {
      if (!args.includes('/wall/probe.mjs')) return originalSpawn(command, args, options);
      probe = new EventEmitter();
      probe.stdout = new PassThrough();
      probe.kill = () => {
        kills++;
      };
      probeStarted();
      return probe;
    };
    syncBuiltinESMExports();
    t.after(() => {
      childProcess.spawn = originalSpawn;
      syncBuiltinESMExports();
    });
    const controller = new AbortController();
    const running = runValidatedSealedScript({
      scriptPath: file,
      player: {},
      signal: controller.signal,
    });
    await started;
    const shared = wallSelfCheck();
    controller.abort();
    let timer;
    try {
      assert.deepEqual(
        await Promise.race([
          running,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('cancellation delayed')), 1000);
          }),
        ]),
        { status: 'cancelled', reason: 'cancelled' },
      );
      assert.equal(kills, 0);
    } finally {
      clearTimeout(timer);
      probe.stdout.end('not json\n');
      probe.emit('close', 0);
    }
    assert.deepEqual(await shared, { ok: false, reason: 'WALL_SELF_CHECK_FAILED' });
    assert.equal(kills, 0);
  },
);
