import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decodeFontMask } from '../src/interface/font-mask.ts';
import { decodeSpriteColors } from '../src/interface/sprite-mask.ts';
import { composeStaticUi } from '../src/interface/static-ui-composite.ts';
import {
  assetFingerprint,
  fontData,
  fontIndex,
  scenarios,
  spriteData,
  spriteIndex,
} from './renderer-oracle/cases.mjs';

const fixture = JSON.parse(
  readFileSync(new URL('./renderer-oracle/synthetic-raster.json', import.meta.url), 'utf8'),
);
const manifest = JSON.parse(
  readFileSync(new URL('../../../tools/lostcity-sources.json', import.meta.url), 'utf8'),
);
const sprites = [0, 1, 2, 3].map((id) => decodeSpriteColors(spriteData, spriteIndex, id));
const font = decodeFontMask(fontData, fontIndex, false);

test('pinned-renderer oracle matches synthetic color, shadow, clip and later paint fixtures', () => {
  assert.equal(
    fixture.clientCommit,
    manifest.components.find((item) => item.name === 'webclient').commit,
  );
  assert.equal(fixture.assetFingerprint, assetFingerprint());
  assert.deepEqual(
    fixture.results.map((item) => item.name),
    scenarios.map((item) => item.name),
  );
  for (const [index, scenario] of scenarios.entries()) {
    const paints = scenario.paints.map((paint) =>
      paint.kind === 'sprite'
        ? {
            kind: 'sprite',
            sprite: sprites[paint.variant],
            origin: { x: paint.x, y: paint.y },
            clip: paint.clip,
          }
        : {
            kind: 'text',
            font,
            text: paint.text,
            baseline: { x: paint.x, y: paint.y },
            alignment: paint.alignment,
            shadowed: paint.shadowed,
            color: paint.color,
            clip: paint.clip,
          },
    );
    const actual = composeStaticUi(8, 7, new Uint32Array(8 * 7).fill(0x223344), paints);
    assert.ok(actual, scenario.name);
    assert.deepEqual([...actual], fixture.results[index].pixels, scenario.name);
  }
});

test('fixtures exercise asymmetric column order and nonzero space advance', () => {
  assert.deepEqual([...sprites[3].pixels], [1, 0x123456, 0, 0, 1, 0x123456]);
  assert.ok(font.glyphs[32].advance > 0);
  assert.ok(font.glyphs[66].pixels.some((pixel) => pixel !== 0));
  assert.ok(
    scenarios.some((scenario) =>
      scenario.paints.some((paint) => paint.text === 'A B' && paint.shadowed),
    ),
  );
});

test('pinned renderer shows no surviving text after fully covering paint', () => {
  const painted = fixture.results.find((item) => item.name === 'fully-covering-later-sprite');
  const absent = fixture.results.find((item) => item.name === 'fully-covering-no-text');
  assert.ok(painted && absent);
  assert.deepEqual(painted.pixels, absent.pixels);
});

test('synthetic fixture fingerprint changes when any input member changes', () => {
  for (const index of [0, 1, 2, 3]) {
    const members = [spriteData, spriteIndex, fontData, fontIndex].map((member) => member.slice());
    members[index][0] ^= 1;
    assert.notEqual(assetFingerprint(members), fixture.assetFingerprint);
  }
});
