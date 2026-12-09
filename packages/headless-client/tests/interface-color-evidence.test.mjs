import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeInterfaceComponents } from '../src/interface/components.ts';
import { SessionObservations } from '../src/session/observations.ts';
import { InterfaceTracker } from '../src/state/interfaces.ts';
import { archive, label, positionedLayer } from './interface-fixture.mjs';

const packet = (name, bytes) => ({ name, payload: Uint8Array.from(bytes) });
const open = (id) => packet('IF_OPENMAIN', [id >> 8, id & 255]);
const color = (id, value) => packet('IF_SETCOLOUR', [id >> 8, id & 255, value >> 8, value & 255]);
const text = (id, normal, active) => [
  ...label(id).slice(0, -16),
  normal >>> 24,
  normal >>> 16,
  normal >>> 8,
  normal,
  active >>> 24,
  active >>> 16,
  active >>> 8,
  active,
  ...new Array(8).fill(0),
];
const components = () =>
  decodeInterfaceComponents(
    archive(
      positionedLayer(1, [{ id: 2, x: 1, y: 1 }], 50, 50),
      text(2, 0x123456, 0x234567),
      text(3, 0x112233, 0x445566),
    ),
  );
const unknown = { status: 'unknown', normal: null, active: null, source: null, revision: null };
const stale = { ...unknown, status: 'stale' };

test('decodes client default colors, signed definitions and type-7 color alignment', () => {
  const gridText = [
    ...label(4)
      .slice(0, 14)
      .map((byte, index) => (index === 2 ? 7 : byte)),
    0,
    0,
    0,
    0x80,
    0,
    0,
    1,
    0,
    0,
    0,
    0,
    0,
    10,
    10,
    10,
    10,
    10,
  ];
  const decoded = decodeInterfaceComponents(archive(text(2, 0xff112233, 0x80123456), gridText));
  assert.deepEqual(decoded.get(2).colors, { normal: -15654349, active: -2146290602 });
  assert.deepEqual(decoded.get(4).colors, { normal: -2147483647, active: 0 });
});

test('retains definition colors and ordered server updates only for the open main tree', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(components());
  assert.deepEqual(tracker.openComponentColorInputs(2), unknown);
  tracker.apply(color(2, 0x7c00));
  tracker.apply(color(3, 0x03e0));
  assert.deepEqual(tracker.openComponentColorInputs(2), unknown);
  tracker.apply(open(1));
  assert.deepEqual(tracker.openComponentColorInputs(2), {
    status: 'known',
    normal: 0xf80000,
    active: 0x234567,
    source: 'server',
    revision: tracker.revision,
  });
  assert.deepEqual(tracker.openComponentColorInputs(1), {
    status: 'known',
    normal: 0,
    active: 0,
    source: 'definition',
    revision: tracker.revision,
  });
  assert.deepEqual(tracker.openComponentColorInputs(3), unknown);
  const revision = tracker.revision;
  tracker.apply(color(2, 0x83ff));
  assert.ok(tracker.revision > revision);
  assert.equal(tracker.openComponentColorInputs(2).normal, 0x00f8f8);
  tracker.apply(color(2, 0));
  assert.equal(tracker.openComponentColorInputs(2).normal, 0);
  assert.equal(tracker.openComponentColorInputs(2).source, 'server');
  const visible = JSON.stringify(tracker.mainInterface());
  assert.equal(visible.includes('Color'), false);
  assert.equal(visible.includes('colors'), false);
  assert.equal(visible.includes('1122867'), false);
  tracker.apply(packet('IF_CLOSE', []));
  assert.deepEqual(tracker.openComponentColorInputs(2), unknown);
  tracker.apply(open(1));
  assert.equal(tracker.openComponentColorInputs(2).normal, 0);
  tracker.invalidate();
  assert.deepEqual(tracker.openComponentColorInputs(2), stale);
});

test('replays ordered pre-definition color updates and preserves static active color', () => {
  const tracker = new InterfaceTracker();
  tracker.apply(color(2, 0x7fff));
  tracker.apply(open(1));
  tracker.apply(color(2, 0xfc00));
  assert.deepEqual(tracker.openComponentColorInputs(2), unknown);
  tracker.setComponents(components());
  assert.equal(tracker.openComponentColorInputs(2).normal, 0xf80000);
  assert.equal(tracker.openComponentColorInputs(2).active, 0x234567);
  for (const [packed, expected] of [
    [0x7fff, 0xf8f8f8],
    [0x03e0, 0x00f800],
    [0x001f, 0x0000f8],
    [0xffff, 0xf8f8f8],
  ]) {
    tracker.apply(color(2, packed));
    assert.equal(tracker.openComponentColorInputs(2).normal, expected);
  }
});

test('rejects malformed packets and missing definition targets without recovery', () => {
  for (const bytes of [[], [0, 2, 0], [0, 2, 0, 0, 0], [0, 9, 0, 0]]) {
    const tracker = new InterfaceTracker();
    tracker.setComponents(components());
    tracker.apply(open(1));
    tracker.apply(packet('IF_SETCOLOUR', bytes));
    assert.deepEqual(tracker.openComponentColorInputs(2), unknown);
    tracker.apply(color(2, 0x7fff));
    assert.deepEqual(tracker.openComponentColorInputs(2), unknown);
  }
  const buffered = new InterfaceTracker();
  buffered.apply(packet('IF_SETCOLOUR', [0, 2, 0]));
  buffered.apply(open(1));
  buffered.setComponents(components());
  assert.deepEqual(buffered.openComponentColorInputs(2), unknown);
});

test('withholds color inputs permanently after backlog or history capacity loss', () => {
  const backlog = new InterfaceTracker();
  for (let i = 0; i < 501; i++) backlog.apply(color(2, i));
  backlog.apply(open(1));
  backlog.setComponents(components());
  assert.deepEqual(backlog.openComponentColorInputs(2), unknown);

  const many = Uint8Array.from([
    4,
    80,
    ...Array.from({ length: 1001 }, (_, i) => label(i + 1)).flat(),
  ]);
  const tracker = new InterfaceTracker();
  tracker.setComponents(decodeInterfaceComponents(many));
  for (let id = 1; id <= 1001; id++) tracker.apply(color(id, id));
  tracker.apply(open(1));
  assert.deepEqual(tracker.openComponentColorInputs(1), unknown);
});

test('many color updates cannot evict open layout guards before or after opening', () => {
  const children = Array.from({ length: 205 }, (_, index) => ({ id: index + 2, x: 0, y: 0 }));
  const definitions = decodeInterfaceComponents(
    archive(positionedLayer(1, children, 50, 50), ...children.map(({ id }) => label(id))),
  );
  for (const beforeOpen of [true, false]) {
    const tracker = new InterfaceTracker();
    tracker.setComponents(definitions);
    tracker.apply(packet('IF_SETPOSITION', [0, 2, 0, 1, 0, 1]));
    if (!beforeOpen) tracker.apply(open(1));
    for (const { id } of children) tracker.apply(color(id, id));
    if (beforeOpen) tracker.apply(open(1));
    tracker.apply(packet('IF_SETTEXT', [0, 3, 88, 10]));
    const main = tracker.mainInterface().main;
    assert.equal(main.complete, false);
    assert.equal(
      main.components.some((component) => component.id === 2),
      false,
    );
    assert.equal(tracker.openComponentColorInputs(2).status, 'known');
  }
});

test('reentrant queued color frames withhold inputs through ordered application', () => {
  const samples = [];
  let inject = false;
  let injected = false;
  const session = new SessionObservations({ nextInt: 0 }, () => {
    if (!inject) return;
    if (!injected) {
      injected = true;
      session.receive(Uint8Array.of(183, 0, 2));
    }
    samples.push(session.interfaceState.openComponentColorInputs(2));
  });
  session.interfaceState.setComponents(components());
  session.receive(Uint8Array.of(211, 0, 1));
  inject = true;
  session.receive(Uint8Array.of(183, 0, 2, 0x7c, 0));
  assert.ok(samples.every((sample) => sample.status === 'unknown'));
  assert.deepEqual(session.interfaceState.openComponentColorInputs(2), unknown);
  session.receive(Uint8Array.of(0, 31));
  assert.equal(session.interfaceState.openComponentColorInputs(2).normal, 0xf8);
});

test('framing failure permanently retires open component color inputs', () => {
  const session = new SessionObservations({ nextInt: 0 });
  session.interfaceState.setComponents(components());
  session.receive(Uint8Array.of(211, 0, 1, 183, 0, 2, 0x7c, 0));
  assert.equal(session.interfaceState.openComponentColorInputs(2).normal, 0xf80000);
  session.receive(Uint8Array.of(0));
  assert.notEqual(session.error, null);
  assert.deepEqual(session.interfaceState.openComponentColorInputs(2), stale);
  session.receive(Uint8Array.of(183, 0, 2, 0, 31));
  assert.deepEqual(session.interfaceState.openComponentColorInputs(2), stale);
});

test('partial session frames withhold color inputs and disconnect makes them stale', () => {
  const session = new SessionObservations({ nextInt: 0 });
  session.interfaceState.setComponents(components());
  session.receive(Uint8Array.of(211, 0, 1));
  assert.equal(session.interfaceState.openComponentColorInputs(2).normal, 0x123456);
  session.receive(Uint8Array.of(183, 0, 2));
  assert.deepEqual(session.interfaceState.openComponentColorInputs(2), unknown);
  session.receive(Uint8Array.of(0x7c, 0));
  assert.equal(session.interfaceState.openComponentColorInputs(2).normal, 0xf80000);
  session.disconnect();
  assert.deepEqual(session.interfaceState.openComponentColorInputs(2), stale);
});
