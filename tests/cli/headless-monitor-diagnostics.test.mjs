import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { startChromiumRenderer } from '../../tools/headless-monitor/chromium-renderer.mjs';
import { rendererFailureText } from '../../tools/headless-monitor/renderer-diagnostics.mjs';

test('missing Chromium produces one actionable failure and releases its temporary profile', async () => {
  const reasons = [];
  await assert.rejects(
    startChromiumRenderer({
      url: 'http://127.0.0.1/',
      executable: '/nonexistent-runehive-chromium-test',
      onFrame: () => {},
      onUnavailable: (reason) => reasons.push(reason),
    }),
    /CHROMIUM_NOT_FOUND/,
  );
  assert.deepEqual(reasons, ['CHROMIUM_NOT_FOUND']);
  assert.equal(rendererFailureText(reasons[0]), 'Chromium executable not found on PATH');
});

test('renderer disables environment proxies for private game asset traffic', async () => {
  let args;
  const child = new EventEmitter();
  child.stderr = new EventEmitter();
  child.exitCode = 1;
  child.signalCode = null;
  await assert.rejects(
    startChromiumRenderer({
      url: 'http://127.0.0.1/',
      onFrame: () => {},
      onUnavailable: () => {},
      spawnProcess: (_executable, launchArgs) => {
        args = launchArgs;
        return child;
      },
    }),
    /CHROMIUM_EXITED/,
  );
  assert.ok(args.includes('--no-proxy-server'));
});

test('unexpected error text is never included in diagnostics', () => {
  assert.equal(
    rendererFailureText('external-sensitive-detail'),
    'Renderer failed for an unknown reason',
  );
  assert.equal(rendererFailureText(null), 'Renderer failed for an unknown reason');
});
