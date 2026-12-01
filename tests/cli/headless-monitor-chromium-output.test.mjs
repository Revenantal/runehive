import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChromiumOutputObserver } from '../../tools/headless-monitor/chromium-output.mjs';
import { rendererFailureText } from '../../tools/headless-monitor/renderer-diagnostics.mjs';

test('finds a local DevTools browser endpoint across split stderr chunks', () => {
  const output = createChromiumOutputObserver();
  output.push('DevTools listening on ws://127.0.');
  assert.equal(output.port(), null);
  output.push('0.1:43210/devtools/browser/abc-123\n');
  assert.equal(output.port(), 43210);
  assert.equal(output.failure(), null);
});

test('refuses non-loopback and invalid endpoint announcements', () => {
  for (const endpoint of [
    'ws://192.0.2.1:80/devtools/browser/abc',
    'ws://127.0.0.1:65536/devtools/browser/abc',
    'ws://127.0.0.1:1234/devtools/page/abc',
  ]) {
    const output = createChromiumOutputObserver();
    output.push(`DevTools listening on ${endpoint}`);
    assert.equal(output.port(), null);
  }
});

test('returns fixed startup categories instead of potentially sensitive stderr', () => {
  const examples = [
    ['No usable sandbox! private-path', 'CHROMIUM_SANDBOX_BLOCKED'],
    ['snap-confine failed: private-path', 'CHROMIUM_SNAP_UNAVAILABLE'],
    ['error while loading shared libraries: private-path', 'CHROMIUM_MISSING_LIBRARY'],
    ['failed to create user data directory private-path', 'CHROMIUM_PROFILE_UNAVAILABLE'],
  ];
  for (const [message, reason] of examples) {
    const output = createChromiumOutputObserver();
    output.push(message);
    assert.equal(output.failure(), reason);
    assert.doesNotMatch(rendererFailureText(reason), /private-path/);
  }
});
