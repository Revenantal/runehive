import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UiState } from '../src/state/ui-state.ts';
import { SessionObservations } from '../src/session/observations.ts';

const packet = (name, bytes) => ({ name, payload: Uint8Array.from(bytes) });
const unknown = { status: 'unknown', enabled: null };
const localUnknown = {
  contextMenu: 'unknown',
  drag: 'unknown',
  hover: 'unknown',
  feedback: 'unknown',
};

test('retains only observed server overlay settings, never inferred local UI state', () => {
  const ui = new UiState();
  assert.deepEqual(ui.multiwaySetting(), unknown);
  assert.deepEqual(ui.rebootNoticeSetting(), unknown);
  assert.deepEqual(ui.local(), localUnknown);
  ui.apply(packet('SET_MULTIWAY', [1]));
  ui.apply(packet('UPDATE_REBOOT_TIMER', [0, 7]));
  assert.deepEqual(ui.multiwaySetting(), { status: 'known', enabled: true });
  assert.deepEqual(ui.rebootNoticeSetting(), { status: 'known', enabled: true });
  ui.apply(packet('SET_MULTIWAY', [0]));
  ui.apply(packet('UPDATE_REBOOT_TIMER', [0, 0]));
  assert.deepEqual(ui.multiwaySetting(), { status: 'known', enabled: false });
  assert.deepEqual(ui.rebootNoticeSetting(), { status: 'known', enabled: false });
  assert.deepEqual(ui.local(), localUnknown);
});

test('malformed packets invalidate only their own setting and never recover silently', () => {
  for (const bytes of [[], [2], [1, 0]]) {
    const ui = new UiState();
    ui.apply(packet('SET_MULTIWAY', [1]));
    ui.apply(packet('SET_MULTIWAY', bytes));
    ui.apply(packet('SET_MULTIWAY', [0]));
    ui.apply(packet('UPDATE_REBOOT_TIMER', [0, 1]));
    assert.deepEqual(ui.multiwaySetting(), unknown);
    assert.deepEqual(ui.rebootNoticeSetting(), { status: 'known', enabled: true });
  }
  for (const bytes of [[], [1], [0, 0, 1]]) {
    const ui = new UiState();
    ui.apply(packet('UPDATE_REBOOT_TIMER', [0, 1]));
    ui.apply(packet('UPDATE_REBOOT_TIMER', bytes));
    ui.apply(packet('UPDATE_REBOOT_TIMER', [0, 0]));
    ui.apply(packet('SET_MULTIWAY', [0]));
    assert.deepEqual(ui.rebootNoticeSetting(), unknown);
    assert.deepEqual(ui.multiwaySetting(), { status: 'known', enabled: false });
  }
});

test('incomplete frames withhold old evidence and disconnect freezes stale values', () => {
  const session = new SessionObservations({ nextInt: 0 });
  session.receive(Uint8Array.of(207, 1, 89, 0, 1));
  assert.deepEqual(session.uiState.multiwaySetting(), { status: 'known', enabled: true });
  assert.deepEqual(session.uiState.rebootNoticeSetting(), { status: 'known', enabled: true });
  session.receive(Uint8Array.of(207));
  assert.deepEqual(session.uiState.multiwaySetting(), unknown);
  assert.deepEqual(session.uiState.rebootNoticeSetting(), unknown);
  assert.deepEqual(session.uiState.local(), localUnknown);
  session.receive(Uint8Array.of(0));
  assert.deepEqual(session.uiState.multiwaySetting(), { status: 'known', enabled: false });
  assert.deepEqual(session.uiState.rebootNoticeSetting(), { status: 'known', enabled: true });
  session.disconnect();
  session.uiState.apply(packet('SET_MULTIWAY', [1]));
  assert.deepEqual(session.uiState.multiwaySetting(), { status: 'stale', enabled: false });
  assert.deepEqual(session.uiState.rebootNoticeSetting(), { status: 'stale', enabled: true });
  assert.deepEqual(session.uiState.local(), {
    contextMenu: 'stale',
    drag: 'stale',
    hover: 'stale',
    feedback: 'stale',
  });
  const next = new SessionObservations({ nextInt: 0 });
  assert.deepEqual(next.uiState.multiwaySetting(), unknown);
  assert.deepEqual(next.uiState.rebootNoticeSetting(), unknown);
});

test('framing failure cannot transiently publish known settings in update callbacks', () => {
  const samples = [];
  const session = new SessionObservations({ nextInt: 0 }, () =>
    samples.push(session.uiState.multiwaySetting().status),
  );
  session.receive(Uint8Array.of(207, 1, 0));
  assert.notEqual(session.error, null);
  assert.ok(samples.includes('unknown'));
  assert.ok(samples.every((status) => status === 'unknown' || status === 'stale'));
  assert.equal(samples.at(-1), 'stale');
  assert.deepEqual(session.uiState.multiwaySetting(), { status: 'stale', enabled: true });
});
