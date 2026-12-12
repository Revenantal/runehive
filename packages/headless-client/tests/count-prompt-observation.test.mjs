import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SessionObservations } from '../src/session/observations.ts';

test('session counts framed count prompts in order, independently for each session', () => {
  const session = new SessionObservations({ nextInt: 0 });
  const other = new SessionObservations({ nextInt: 0 });
  session.receive(Uint8Array.from([210, 210]));
  assert.equal(session.countPrompt().sequence, 2);
  assert.equal(other.countPrompt().sequence, 0);
});

test('count prompt follows graphical client closing packets, including same-ID reopen', () => {
  for (const close of [[211, 0, 1], [158, 0, 1, 0, 2], [171], [16, 0, 2]]) {
    const session = new SessionObservations({ nextInt: 0 });
    session.receive(Uint8Array.from([211, 0, 1, 210, ...close]));
    assert.deepEqual(session.countPrompt(), { sequence: 1, open: false, fresh: true });
  }
  for (const nonClose of [
    [166, 0, 1],
    [240, 0, 1],
  ]) {
    const session = new SessionObservations({ nextInt: 0 });
    session.receive(Uint8Array.from([210, ...nonClose]));
    assert.deepEqual(session.countPrompt(), { sequence: 1, open: true, fresh: true });
  }
});

test('partial closing packet withholds prompt freshness until complete', () => {
  const session = new SessionObservations({ nextInt: 0 });
  session.receive(Uint8Array.from([210, 211, 0]));
  assert.deepEqual(session.countPrompt(), { sequence: 1, open: true, fresh: false });
  session.receive(Uint8Array.from([1]));
  assert.deepEqual(session.countPrompt(), { sequence: 1, open: false, fresh: true });
});
