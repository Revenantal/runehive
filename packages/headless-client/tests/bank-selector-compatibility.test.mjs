import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { matchesBankSelectorDefinition } from '../src/interface/bank-selector-definition.ts';
import {
  decodeInterfaceComponents,
  loadInterfaceComponents,
  loadedInterfaceSnapshot,
} from '../src/interface/components.ts';
import { InterfaceTracker } from '../src/state/interfaces.ts';
import { archive, graphicButton, layer } from './interface-fixture.mjs';

const digest = '3968805e8984826a60a9b9b90bd3fbbaa923c44947ba6e1b93daf4ff0af23903';
const word = (n) => [n >> 8, n & 255];
const selector = (id, value) => {
  const graphic = graphicButton(id);
  graphic[3] = 5;
  return [
    ...graphic.slice(0, 12),
    1,
    1,
    ...word(value),
    1,
    ...word(3),
    ...word(5),
    ...word(115),
    ...word(0),
    ...graphic.slice(14),
  ];
};
const definitions = () => {
  const bytes = archive(layer(5292, [5386, 5387]), selector(5386, 1), selector(5387, 0));
  bytes.set(word(5388));
  return decodeInterfaceComponents(bytes);
};
const open = (id) => ({ name: 'IF_OPENMAIN', payload: Uint8Array.from(word(id)) });

const rawArchive = (data) => {
  const number = (n, size) =>
    Array.from({ length: size }, (_, i) => (n >>> (8 * (size - 1 - i))) & 255);
  const hash = [...'DATA'].reduce((v, c) => (Math.imul(v, 61) + c.charCodeAt(0) - 32) >>> 0, 0);
  const body = Uint8Array.from([
    0,
    1,
    ...number(hash, 4),
    ...number(data.length, 3),
    ...number(data.length, 3),
    ...data,
  ]);
  return Uint8Array.from([...number(body.length, 3), ...number(body.length, 3), ...body]);
};
const load = (bytes) => {
  const checksums = new Uint8Array(40);
  new DataView(checksums.buffer).setUint32(12, crc32(bytes));
  return loadInterfaceComponents(
    { archive: async () => bytes, bzip: (input) => input.subarray(4) },
    checksums,
    new AbortController().signal,
  );
};

test('matches synthetic structural metadata but rejects missing and mismatched definitions', () => {
  assert.equal(matchesBankSelectorDefinition(definitions()), true);
  for (const mutate of [
    (m) => m.delete(5292),
    (m) => m.delete(5386),
    (m) => m.set(5386, { ...m.get(5386), selector: null }),
    (m) => m.set(5386, { ...m.get(5386), selector: { varp: 115, value: 0 } }),
    (m) => m.set(5387, { ...m.get(5387), selector: { varp: 116, value: 0 } }),
    (m) => m.set(5387, { ...m.get(5387), buttonType: 1 }),
    (m) => m.set(5292, { ...m.get(5292), children: [5386], childPositions: [{ x: 0, y: 0 }] }),
    (m) =>
      m.set(5292, {
        ...m.get(5292),
        children: [5386, 5387, 9999],
        childPositions: [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
          { x: 0, y: 0 },
        ],
      }),
  ]) {
    const components = definitions();
    mutate(components);
    assert.equal(matchesBankSelectorDefinition(components), false);
  }
});

test('a caller cannot forge a definitions and digest pair or mutate installed definitions', () => {
  const components = definitions();
  const state = new InterfaceTracker();
  state.setComponents(components, digest);
  state.apply(open(5292));
  assert.equal(state.bankSelectorCompatibility(), null);
  const before = state.mainInterface();
  components.get(5292).children.length = 0;
  components.clear();
  assert.deepEqual(state.mainInterface(), before);
  state.setLoadedComponents({ components: definitions(), sha256: digest });
  assert.equal(state.bankSelectorCompatibility(), null);
  assert.equal(loadedInterfaceSnapshot({ components: definitions(), sha256: digest }), null);
});

test('loader fingerprints verified copied bytes and isolates all returned snapshots', async () => {
  const bytes = rawArchive(archive(layer(1, [])));
  const loaded = await load(bytes);
  const first = loadedInterfaceSnapshot(loaded);
  assert.equal(first.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.ok(first.components.has(1));
  first.components.get(1).children.push(99);
  first.components.clear();
  const second = loadedInterfaceSnapshot(loaded);
  assert.deepEqual(second.components.get(1).children, []);
  const state = new InterfaceTracker();
  state.setLoadedComponents(loaded);
  state.apply(open(1));
  second.components.clear();
  assert.equal(state.mainInterface().main.id, 1);
  assert.equal(state.bankSelectorCompatibility(), null);
  const checksums = new Uint8Array(40);
  new DataView(checksums.buffer).setUint32(12, crc32(bytes));
  bytes[bytes.length - 1] ^= 1;
  await assert.rejects(
    loadInterfaceComponents(
      { archive: async () => bytes, bzip: (input) => input.subarray(4) },
      checksums,
      new AbortController().signal,
    ),
    /CRC_MISMATCH/,
  );
});
