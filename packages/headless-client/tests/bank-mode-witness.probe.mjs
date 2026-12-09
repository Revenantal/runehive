// Offline opt-in probe using a local captured witness archive, never a game connection.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { loadInterfaceComponents } from '../src/interface/components.ts';
import { SessionObservations } from '../src/session/observations.ts';

const bytes = readFileSync(process.env.RUNEHIVE_WITNESS_INTERFACE);
const checksums = new Uint8Array(40);
new DataView(checksums.buffer).setUint32(12, crc32(bytes));
const source = {
  archive: async () => bytes,
  bzip(input, max) {
    const result = spawnSync('bzip2', ['-dc'], { input, maxBuffer: max + 1 });
    if (result.status !== 0) throw new Error('BZIP_DECOMPRESSION_FAILED');
    return result.stdout;
  },
};
const word = (n) => [n >> 8, n & 255];
const varp = (id, value) => Uint8Array.of(203, ...word(id), value);
const open = (id) => Uint8Array.of(211, ...word(id));

test('bank mode requires post-opening server evidence and rejects reopen and history loss', async () => {
  const loaded = await loadInterfaceComponents(source, checksums, new AbortController().signal);
  const session = new SessionObservations({ nextInt: 0 });
  session.interfaceState.setLoadedComponents(loaded);
  session.receive(varp(115, 0));
  session.receive(open(5292));
  assert.equal(session.bankMode.capture(), null);
  session.receive(varp(116, 1));
  assert.equal(session.bankMode.capture(), null);
  session.receive(varp(115, 0));
  const item = session.bankMode.capture();
  assert.equal(item.mode, 'item');
  assert.equal(session.bankMode.isCurrent(item), true);
  session.receive(varp(115, 1));
  const note = session.bankMode.laterReport(item);
  assert.equal(note.mode, 'note');
  assert.ok(note.sequence > item.sequence);
  session.receive(open(5292));
  assert.equal(session.bankMode.isCurrent(note), false);
  assert.equal(session.bankMode.laterReport(item), null);
  assert.equal(session.bankMode.capture(), null);
  session.receive(varp(115, 1));
  assert.equal(session.bankMode.capture().mode, 'note');
  session.interfaceState.apply({ name: 'IF_SETCOLOUR', payload: Uint8Array.of(0) });
  assert.equal(session.bankMode.capture(), null);
});
