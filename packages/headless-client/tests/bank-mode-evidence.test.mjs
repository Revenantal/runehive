import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BankModeEvidence } from '../src/session/bank-mode-evidence.ts';
import { SessionObservations } from '../src/session/observations.ts';
import { ServerVarpEvidence } from '../src/state/server-varp-evidence.ts';

const small = (id, value) => ({
  name: 'VARP_SMALL',
  payload: Uint8Array.of(id >> 8, id & 255, value & 255),
});
const setup = () => {
  const interfaces = {
    generation: null,
    revision: 0,
    bankSelectorGeneration() {
      return this.generation;
    },
    bankSelectorAppliedGeneration() {
      return this.generation;
    },
  };
  const varps = new ServerVarpEvidence();
  const bank = new BankModeEvidence(interfaces, varps);
  const report = (id, value) => {
    const packet = small(id, value);
    bank.noteInput();
    varps.apply(packet);
    bank.notePacket(packet);
  };
  return { interfaces, varps, bank, report };
};

test('requires an explicit 0/1 report after the recognized opening', () => {
  const { interfaces, bank, report } = setup();
  report(115, 1);
  interfaces.generation = 1;
  assert.equal(bank.capture(), null);
  report(116, 0);
  assert.equal(bank.capture(), null);
  report(115, 2);
  assert.equal(bank.capture(), null);
  report(115, 0);
  const item = bank.capture();
  assert.equal(item.mode, 'item');
  assert.equal(item.sequence, 4);
  assert.ok(Object.isFrozen(item));
  assert.equal(bank.isCurrent(item), true);
  assert.equal(bank.isCurrent({ ...item }), false);
  assert.equal(bank.laterReport({ ...item }), null);
  report(115, 1);
  assert.equal(bank.isCurrent(item), false);
  const note = bank.laterReport(item);
  assert.equal(note.mode, 'note');
  assert.ok(note.sequence > item.sequence);
  assert.equal(bank.laterReport(note), null);
  report(115, 1);
  assert.equal(bank.laterReport(note).mode, 'note');
});

test('opening, interface revision, input and framing history invalidate old tokens', () => {
  const { interfaces, bank, report, varps } = setup();
  interfaces.generation = 7;
  report(115, 0);
  let old = bank.capture();
  bank.noteInput();
  assert.equal(bank.isCurrent(old), false);
  assert.equal(bank.laterReport(old), null);
  report(116, 1);
  assert.equal(bank.laterReport(old), null);
  report(115, 1);
  assert.equal(bank.laterReport(old).mode, 'note');
  old = bank.capture();
  bank.notePending();
  report(115, 0);
  assert.equal(bank.laterReport(old), null);
  old = bank.capture();
  interfaces.revision++;
  report(115, 1);
  assert.equal(bank.isCurrent(old), false);
  assert.equal(bank.laterReport(old), null);
  old = bank.capture();
  interfaces.generation = 8;
  assert.equal(bank.capture(), null);
  report(115, 0);
  assert.equal(bank.laterReport(old), null);
  old = bank.capture();
  varps.invalidate();
  assert.equal(bank.capture(), null);
  assert.equal(bank.isCurrent(old), false);
  assert.equal(bank.laterReport(old), null);
});

test('ordered session frames withhold synthetic recognized-bank evidence on partial and reentrant input', () => {
  let inject = false;
  let injected = false;
  const seen = [];
  const session = new SessionObservations({ nextInt: 0 }, () => {
    if (!inject) return;
    if (!injected) {
      injected = true;
      session.receive(Uint8Array.of(203, 0, 115));
    }
    seen.push(session.bankMode.capture());
  });
  // Synthetic recognition isolates session ordering; real recognition is covered by the offline probe.
  session.interfaceState.bankSelectorGeneration = () => 1;
  session.interfaceState.bankSelectorAppliedGeneration = () => 1;
  session.receive(Uint8Array.of(203, 0, 115, 0));
  const baseline = session.bankMode.capture();
  assert.equal(baseline.mode, 'item');
  session.receive(Uint8Array.of(203, 0, 115));
  assert.equal(session.bankMode.capture(), null);
  assert.equal(session.bankMode.isCurrent(baseline), false);
  session.receive(Uint8Array.of(1));
  assert.equal(session.bankMode.capture().mode, 'note');
  assert.equal(session.bankMode.laterReport(baseline), null);
  inject = true;
  session.receive(Uint8Array.of(203, 0, 115, 0));
  assert.ok(seen.every((value) => value === null));
  assert.equal(session.bankMode.capture(), null);
  inject = false;
  session.receive(Uint8Array.of(1));
  assert.equal(session.bankMode.capture().mode, 'note');
  session.disconnect();
  assert.equal(session.bankMode.capture(), null);
});

test('retains a coalesced report only after all ordered frames settle', () => {
  const session = new SessionObservations({ nextInt: 0 });
  session.interfaceState.bankSelectorGeneration = () => 1;
  session.interfaceState.bankSelectorAppliedGeneration = () => 1;
  session.receive(Uint8Array.of(203, 0, 115, 1, 203, 0, 116, 0));
  assert.equal(session.bankMode.capture()?.mode, 'note');
  session.disconnect();
});

test('lost varp history, malformed report and counter exhaustion fail closed', () => {
  const { interfaces, bank, report, varps } = setup();
  interfaces.generation = 1;
  report(115, 0);
  const token = bank.capture();
  varps.apply({ name: 'VARP_SMALL', payload: Uint8Array.of(0, 115) });
  assert.equal(bank.capture(), null);
  assert.equal(bank.isCurrent(token), false);
  const other = setup();
  other.interfaces.generation = 1;
  other.report(115, 0);
  other.bank.inputRevision = Number.MAX_SAFE_INTEGER;
  other.bank.noteInput();
  assert.equal(other.bank.capture(), null);
});
