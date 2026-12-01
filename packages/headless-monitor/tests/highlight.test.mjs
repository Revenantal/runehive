import { test } from 'node:test';
import assert from 'node:assert/strict';
import Prism from 'prismjs';

test('JavaScript highlighting escapes markup and includes syntax tokens', () => {
  const source = 'const example = "<img src=x onerror=bad()>";';
  const html = Prism.highlight(source, Prism.languages.javascript, 'javascript');
  assert.match(html, /class="token keyword"/);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<img/i);
});
