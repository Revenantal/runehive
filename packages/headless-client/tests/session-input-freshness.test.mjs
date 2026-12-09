import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SessionObservations } from '../src/session/observations.ts';

const capture = (session) => session.scene.commitCapture(session.scene.beginCapture(), true);
const unknown = { status: 'unknown', enabled: null };

test('queued partial input immediately retires scene tickets and withholds UI until settled', () => {
  let inject = false;
  let injected = false;
  let callbackSample;
  const session = new SessionObservations({ nextInt: 0 }, () => {
    if (!inject || injected) return;
    injected = true;
    session.receive(Uint8Array.of(207));
    callbackSample = {
      current: ticket.isCurrent(),
      capture: capture(session),
      multiway: session.uiState.multiwaySetting(),
      reboot: session.uiState.rebootNoticeSetting(),
    };
  });
  session.receive(Uint8Array.of(207, 1, 89, 0, 1));
  const ticket = capture(session);
  assert.ok(ticket?.isCurrent());
  inject = true;
  session.receive(Uint8Array.of(203, 0, 42, 1));
  assert.deepEqual(callbackSample, {
    current: false,
    capture: null,
    multiway: unknown,
    reboot: unknown,
  });
  assert.equal(ticket.isCurrent(), false);
  assert.equal(capture(session), null);
  assert.deepEqual(session.uiState.multiwaySetting(), unknown);
  session.receive(Uint8Array.of(0));
  assert.deepEqual(session.uiState.multiwaySetting(), { status: 'known', enabled: false });
  assert.deepEqual(session.uiState.rebootNoticeSetting(), { status: 'known', enabled: true });
  assert.ok(capture(session)?.isCurrent());
  assert.equal(ticket.isCurrent(), false);
});

test('a queued batch keeps scene and UI withheld through its penultimate packet', () => {
  let inject = false;
  let injected = false;
  const samples = [];
  const session = new SessionObservations({ nextInt: 0 }, () => {
    if (!inject) return;
    if (!injected) {
      injected = true;
      session.receive(Uint8Array.of(203, 0, 42, 2, 207, 0));
    }
    samples.push({ capture: capture(session), ui: session.uiState.multiwaySetting() });
  });
  session.receive(Uint8Array.of(207, 1));
  inject = true;
  session.receive(Uint8Array.of(203, 0, 42, 1));
  assert.deepEqual(samples[0], { capture: null, ui: unknown });
  assert.deepEqual(samples[1], { capture: null, ui: unknown });
  assert.ok(samples[2].capture?.isCurrent());
  assert.deepEqual(samples[2].ui, { status: 'known', enabled: false });
});

test('callbacks cannot read a UI setting before a later buffered update', () => {
  const samples = [];
  let sampling = false;
  const session = new SessionObservations({ nextInt: 0 }, () => {
    if (sampling)
      samples.push({ capture: capture(session), ui: session.uiState.multiwaySetting() });
  });
  session.receive(Uint8Array.of(207, 1));
  const ticket = capture(session);
  assert.ok(ticket?.isCurrent());
  sampling = true;
  session.receive(Uint8Array.of(203, 0, 42, 1, 207, 0));
  assert.deepEqual(samples[0].ui, unknown);
  assert.deepEqual(samples[1].ui, { status: 'known', enabled: false });
  assert.ok(samples[1].capture?.isCurrent());
  assert.equal(ticket.isCurrent(), true);
});

test('disconnect with queued partial input permanently retires scene and UI', () => {
  let inject = false;
  let injected = false;
  const session = new SessionObservations({ nextInt: 0 }, () => {
    if (!inject || injected) return;
    injected = true;
    session.receive(Uint8Array.of(207));
  });
  session.receive(Uint8Array.of(207, 1));
  const ticket = capture(session);
  assert.ok(ticket?.isCurrent());
  inject = true;
  session.receive(Uint8Array.of(203, 0, 42, 1));
  session.disconnect();
  session.receive(Uint8Array.of(0));
  assert.equal(ticket.isCurrent(), false);
  assert.equal(capture(session), null);
  assert.deepEqual(session.uiState.multiwaySetting(), { status: 'stale', enabled: true });
});

test('queued framing failure cannot publish current scene or UI before invalidation', () => {
  let inject = false;
  let injected = false;
  const samples = [];
  const session = new SessionObservations({ nextInt: 0 }, () => {
    if (!inject) return;
    if (!injected) {
      injected = true;
      session.receive(Uint8Array.of(0));
    }
    samples.push({
      current: ticket.isCurrent(),
      capture: capture(session),
      ui: session.uiState.multiwaySetting(),
    });
  });
  session.receive(Uint8Array.of(207, 1));
  const ticket = capture(session);
  assert.ok(ticket?.isCurrent());
  inject = true;
  session.receive(Uint8Array.of(203, 0, 42, 1));
  assert.notEqual(session.error, null);
  assert.ok(samples.length >= 2);
  assert.ok(
    samples.every(
      (sample) => !sample.current && sample.capture === null && sample.ui.status !== 'known',
    ),
  );
  assert.equal(samples.at(-1).ui.status, 'stale');
});
