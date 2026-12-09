// Offline opt-in probe: run with a local captured witness archive path; no game connection.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { loadInterfaceComponents, loadedInterfaceSnapshot } from '../src/interface/components.ts';
import { SessionObservations } from '../src/session/observations.ts';
import { InterfaceTracker } from '../src/state/interfaces.ts';

const bytes = readFileSync(process.env.RUNEHIVE_WITNESS_INTERFACE);
const checksums = new Uint8Array(40);
new DataView(checksums.buffer).setUint32(12, crc32(bytes));
const word = (n) => [n >> 8, n & 255];
const open = (id) => ({ name: 'IF_OPENMAIN', payload: Uint8Array.from(word(id)) });
const source = {
  archive: async () => bytes,
  bzip(input, max) {
    const result = spawnSync('bzip2', ['-dc'], { input, maxBuffer: max + 1 });
    if (result.status !== 0) throw new Error('BZIP_DECOMPRESSION_FAILED');
    return result.stdout;
  },
};
const load = (host = source) =>
  loadInterfaceComponents(host, checksums, new AbortController().signal);

test('actual captured witness is recognized only in fresh ordered open state', async () => {
  const loaded = await load();
  assert.equal(
    loadedInterfaceSnapshot(loaded).sha256,
    '3968805e8984826a60a9b9b90bd3fbbaa923c44947ba6e1b93daf4ff0af23903',
  );
  const state = new InterfaceTracker();
  state.setLoadedComponents(loaded);
  assert.equal(state.bankSelectorCompatibility(), null);
  state.apply(open(5292));
  assert.deepEqual(state.bankSelectorCompatibility(), { revision: state.revision });
  const exposed = loadedInterfaceSnapshot(loaded);
  exposed.components.get(5386).selector.value = 0;
  exposed.components.clear();
  assert.ok(state.bankSelectorCompatibility());
  state.setLoadedComponents({ ...loaded });
  assert.equal(state.bankSelectorCompatibility(), null);
  state.setLoadedComponents(loaded);
  assert.ok(state.bankSelectorCompatibility());
  state.apply(open(1));
  assert.equal(state.bankSelectorCompatibility(), null);
  state.apply(open(5292));
  assert.ok(state.bankSelectorCompatibility());
  state.apply({ name: 'IF_CLOSE', payload: new Uint8Array() });
  assert.equal(state.bankSelectorCompatibility(), null);
  state.apply(open(5292));
  state.invalidate();
  assert.equal(state.bankSelectorCompatibility(), null);

  const forged = new InterfaceTracker();
  forged.setLoadedComponents({ ...loaded });
  forged.apply(open(5292));
  assert.equal(forged.bankSelectorCompatibility(), null);
  const backlog = new InterfaceTracker();
  for (let i = 0; i < 501; i++) backlog.apply(open(5292));
  backlog.setLoadedComponents(loaded);
  assert.equal(backlog.bankSelectorCompatibility(), null);
});

test('partial and reentrant ordered frames withhold witness recognition', async () => {
  const loaded = await load();
  const samples = [];
  let inject = false;
  let injected = false;
  const session = new SessionObservations({ nextInt: 0 }, () => {
    if (!inject) return;
    if (!injected) {
      injected = true;
      session.receive(Uint8Array.of(211, ...word(1)));
    }
    samples.push(session.interfaceState.bankSelectorCompatibility());
  });
  session.interfaceState.setLoadedComponents(loaded);
  session.receive(Uint8Array.of(211, ...word(5292)));
  assert.ok(session.interfaceState.bankSelectorCompatibility());
  session.receive(Uint8Array.of(183, ...word(5386)));
  assert.equal(session.interfaceState.bankSelectorCompatibility(), null);
  session.receive(Uint8Array.of(0, 0));
  assert.ok(session.interfaceState.bankSelectorCompatibility());
  inject = true;
  session.receive(Uint8Array.of(183, ...word(5386), 0, 0));
  assert.ok(samples.length > 0);
  assert.ok(samples.every((sample) => sample === null));
  assert.equal(session.interfaceState.bankSelectorCompatibility(), null);
  inject = false;
  session.receive(Uint8Array.of(211, ...word(5292)));
  assert.ok(session.interfaceState.bankSelectorCompatibility());
  session.receive(Uint8Array.of(0));
  assert.notEqual(session.error, null);
  assert.equal(session.interfaceState.bankSelectorCompatibility(), null);
});

test('altered decompressor output cannot inherit the witness archive fingerprint', async () => {
  const loaded = await load({
    ...source,
    bzip(input, max) {
      const output = source.bzip(input, max);
      const index = output.indexOf(Buffer.from('Withdraw'));
      assert.notEqual(index, -1);
      output[index] = 88;
      return output;
    },
  });
  const state = new InterfaceTracker();
  state.setLoadedComponents(loaded);
  state.apply(open(5292));
  assert.equal(state.bankSelectorCompatibility(), null);
});
