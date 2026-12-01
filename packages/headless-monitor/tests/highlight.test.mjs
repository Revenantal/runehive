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

test('variable panel has a wide layout and a narrow stacked fallback', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../web/monitor.css', import.meta.url), 'utf8');
  assert.match(html, /id="debug-variables"[^>]*aria-label="Script variables"/);
  assert.match(css, /'view variables script'/);
  assert.match(css, /'variables variables'/);
  assert.match(css, /@media \(min-width: 1450px\)/);
});
