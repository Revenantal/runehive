import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ServerVarpEvidence } from '../src/state/server-varp-evidence.ts';
import { SessionObservations } from '../src/session/observations.ts';

const packet = (name, bytes) => ({ name, payload: Uint8Array.from(bytes) });
const small = (id, value) => packet('VARP_SMALL', [id >> 8, id & 255, value & 255]);
const large = (id, value) =>
  packet('VARP_LARGE', [id >> 8, id & 255, value >>> 24, value >> 16, value >> 8, value]);
const unknown = { status: 'unknown', value: null, sequence: null };

test('retains distinct signed server reports with a global sequence for every update', () => {
  const evidence = new ServerVarpEvidence();
  assert.deepEqual(evidence.view(42), unknown);
  evidence.apply(small(42, -128));
  evidence.apply(large(7, -2147483648));
  assert.deepEqual(evidence.view(42), { status: 'known', value: -128, sequence: 1 });
  assert.deepEqual(evidence.view(7), { status: 'known', value: -2147483648, sequence: 2 });
  evidence.apply(small(42, -128));
  assert.deepEqual(evidence.view(42), { status: 'known', value: -128, sequence: 3 });
  evidence.apply(large(42, 2147483647));
  assert.deepEqual(evidence.view(42), { status: 'known', value: 2147483647, sequence: 4 });
  evidence.apply(packet('RESET_CLIENT_VARCACHE', []));
  assert.deepEqual(evidence.view(42), { status: 'known', value: 2147483647, sequence: 4 });
  for (const invalid of [-1, 65536, 1.5, NaN]) assert.deepEqual(evidence.view(invalid), unknown);
  const copy = evidence.view(42);
  copy.value = 0;
  assert.equal(evidence.view(42).value, 2147483647);
});

test('malformed varp data permanently invalidates all internal varp reports only', () => {
  for (const [name, payload] of [
    ['VARP_SMALL', []],
    ['VARP_SMALL', [0, 42]],
    ['VARP_SMALL', [0, 42, 1, 0]],
    ['VARP_LARGE', [0, 42, 0, 0, 0]],
    ['VARP_LARGE', [0, 42, 0, 0, 0, 1, 0]],
  ]) {
    const evidence = new ServerVarpEvidence();
    evidence.apply(small(42, 1));
    evidence.apply(packet(name, payload));
    evidence.apply(small(42, 2));
    assert.deepEqual(evidence.view(42), unknown);
    assert.deepEqual(evidence.view(7), unknown);
    evidence.invalidate();
    assert.deepEqual(evidence.view(42), { status: 'stale', value: null, sequence: null });
  }
});

test('capacity exhaustion fails closed rather than evicting or retaining partial evidence', () => {
  const evidence = new ServerVarpEvidence();
  for (let id = 0; id < 1024; id++) evidence.apply(small(id, id));
  evidence.apply(small(0, 4));
  assert.deepEqual(evidence.view(0), { status: 'known', value: 4, sequence: 1025 });
  evidence.apply(small(1024, 3));
  assert.deepEqual(evidence.view(0), unknown);
  assert.deepEqual(evidence.view(1024), unknown);
  evidence.apply(small(0, 5));
  assert.deepEqual(evidence.view(0), unknown);
});

test('sequence exhaustion invalidates evidence instead of reusing sequence numbers', () => {
  const evidence = new ServerVarpEvidence();
  evidence.apply(small(42, 1));
  evidence.sequence = Number.MAX_SAFE_INTEGER;
  evidence.apply(small(42, 1));
  assert.deepEqual(evidence.view(42), unknown);
});

test('disconnect freezes stale reports and a new session starts with no evidence', () => {
  const first = new SessionObservations({ nextInt: 0 });
  first.receive(Uint8Array.of(203, 0, 42, 1, 203, 0, 42, 1));
  assert.deepEqual(first.serverVarps.view(42), { status: 'known', value: 1, sequence: 2 });
  assert.equal(first.evidence.runMode().status, 'unknown');
  first.receive(Uint8Array.of(203, 0, 173, 1));
  assert.deepEqual(first.evidence.runMode(), { status: 'known', mode: 'run' });
  assert.deepEqual(first.serverVarps.view(173), { status: 'known', value: 1, sequence: 3 });
  first.disconnect();
  first.receive(Uint8Array.of(203, 0, 42, 2));
  first.serverVarps.apply(small(42, 2));
  assert.deepEqual(first.serverVarps.view(42), { status: 'stale', value: 1, sequence: 2 });
  assert.deepEqual(first.serverVarps.view(7), { status: 'stale', value: null, sequence: null });
  const next = new SessionObservations({ nextInt: 0 });
  assert.deepEqual(next.serverVarps.view(42), unknown);
  next.receive(Uint8Array.of(203, 0, 42, 2));
  assert.deepEqual(next.serverVarps.view(42), { status: 'known', value: 2, sequence: 1 });
});

test('incomplete frames withhold reports until all ordered updates are applied', () => {
  const samples = [];
  const session = new SessionObservations({ nextInt: 0 }, () =>
    samples.push(session.serverVarps.view(42)),
  );
  session.receive(Uint8Array.of(203, 0, 42, 1));
  session.receive(Uint8Array.of(203, 0, 42));
  assert.deepEqual(session.serverVarps.view(42), unknown);
  session.receive(Uint8Array.of(2));
  assert.deepEqual(session.serverVarps.view(42), { status: 'known', value: 2, sequence: 2 });
  assert.ok(samples.some((sample) => sample.status === 'unknown'));
  session.receive(Uint8Array.of(203));
  session.disconnect();
  assert.deepEqual(session.serverVarps.view(42), { status: 'stale', value: 2, sequence: 2 });
});

test('callbacks cannot observe a superseded report within a received batch', () => {
  const samples = [];
  const session = new SessionObservations({ nextInt: 0 }, () =>
    samples.push(session.serverVarps.view(42)),
  );
  session.receive(Uint8Array.of(203, 0, 42, 1, 203, 0, 42, 2));
  assert.deepEqual(samples, [unknown, { status: 'known', value: 2, sequence: 2 }]);
});

test('reentrant input is copied and applied after the entire outer batch', () => {
  const samples = [];
  let injected = false;
  const session = new SessionObservations({ nextInt: 0 }, () => {
    samples.push(session.serverVarps.view(42));
    if (!injected) {
      injected = true;
      const nested = Uint8Array.of(203, 0, 42, 3);
      session.receive(nested);
      assert.deepEqual(session.serverVarps.view(42), unknown);
      nested[3] = 9;
    }
  });
  session.receive(Uint8Array.of(203, 0, 42, 1, 203, 0, 42, 2));
  assert.deepEqual(samples, [unknown, unknown, { status: 'known', value: 3, sequence: 3 }]);
  assert.deepEqual(session.serverVarps.view(42), { status: 'known', value: 3, sequence: 3 });
});

test('queued fragmented input stays unknown until all queued batches are applied', () => {
  const samples = [];
  let injected = false;
  const session = new SessionObservations({ nextInt: 0 }, () => {
    samples.push(session.serverVarps.view(42));
    if (!injected) {
      injected = true;
      session.receive(Uint8Array.of(203, 0));
      session.receive(Uint8Array.of(42, 3, 203, 0, 42, 4));
    }
  });
  session.receive(Uint8Array.of(203, 0, 42, 1, 203, 0, 42, 2));
  assert.ok(samples.slice(0, -1).every((sample) => sample.status === 'unknown'));
  assert.deepEqual(samples.at(-1), { status: 'known', value: 4, sequence: 4 });
});

test('queued framing errors retire reports rather than publishing the outer batch', () => {
  const samples = [];
  let injected = false;
  const session = new SessionObservations({ nextInt: 0 }, () => {
    samples.push(session.serverVarps.view(42));
    if (!injected) {
      injected = true;
      session.receive(Uint8Array.of(0));
    }
  });
  session.receive(Uint8Array.of(203, 0, 42, 1, 203, 0, 42, 2));
  assert.notEqual(session.error, null);
  assert.ok(samples.every((sample) => sample.status !== 'known'));
  assert.deepEqual(samples.at(-1), { status: 'stale', value: 2, sequence: 2 });
});

test('reentrant input capacity exhaustion permanently invalidates the session', () => {
  let injected = false;
  const session = new SessionObservations({ nextInt: 0 }, () => {
    if (injected) return;
    injected = true;
    session.receive(new Uint8Array(1024 * 1024 + 1));
  });
  session.receive(Uint8Array.of(203, 0, 42, 1, 203, 0, 42, 2));
  assert.equal(session.error, 'REENTRANT_INPUT_LIMIT');
  assert.deepEqual(session.serverVarps.view(42), { status: 'stale', value: 1, sequence: 1 });
  session.receive(Uint8Array.of(203, 0, 42, 3));
  assert.deepEqual(session.serverVarps.view(42), { status: 'stale', value: 1, sequence: 1 });
});

test('reentrant chunk count is bounded even for empty chunks', () => {
  let injected = false;
  const session = new SessionObservations({ nextInt: 0 }, () => {
    if (injected) return;
    injected = true;
    for (let i = 0; i < 1025; i++) session.receive(new Uint8Array());
  });
  session.receive(Uint8Array.of(203, 0, 42, 1));
  assert.equal(session.error, 'REENTRANT_INPUT_LIMIT');
  assert.equal(session.serverVarps.view(42).status, 'stale');
});

test('framing errors withhold varps from callbacks before invalidation', () => {
  const samples = [];
  const session = new SessionObservations({ nextInt: 0 }, () =>
    samples.push(session.serverVarps.view(42)),
  );
  session.receive(Uint8Array.of(203, 0, 42, 1, 0));
  assert.notEqual(session.error, null);
  assert.ok(samples.some((sample) => sample.status === 'unknown'));
  assert.ok(samples.every((sample) => sample.status !== 'known'));
  assert.deepEqual(samples.at(-1), { status: 'stale', value: 1, sequence: 1 });
});

test('protocol framing failure makes already received reports stale', () => {
  const session = new SessionObservations({ nextInt: 0 });
  session.receive(Uint8Array.of(203, 0, 42, 1));
  session.receive(Uint8Array.of(0));
  assert.notEqual(session.error, null);
  assert.deepEqual(session.serverVarps.view(42), { status: 'stale', value: 1, sequence: 1 });
});
