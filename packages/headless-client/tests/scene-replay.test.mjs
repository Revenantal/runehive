import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SessionObservations } from '../src/session/observations.ts';
import { replaySceneJournal } from '../src/navigation/scene-replay.ts';

const original = { id: 1276, x: 3246, z: 3259, level: 0, shape: 10, rotation: 0 };
const zones = [{ x: 3240, z: 3256, level: 0 }];
function start() {
  const session = new SessionObservations({ nextInt: 0 });
  const bits = [
    [1, 1],
    [3, 2],
    [0, 2],
    [50, 7],
    [40, 7],
    [0, 2],
  ]
    .map(([n, width]) => n.toString(2).padStart(width, '0'))
    .join('');
  const player = Array.from({ length: Math.ceil(bits.length / 8) }, (_, i) =>
    parseInt(bits.slice(i * 8, i * 8 + 8).padEnd(8, '0'), 2),
  );
  session.receive(Uint8Array.from([231, 1, 150, 1, 151, 167, 0, player.length, ...player]));
  return session;
}

test('replays received reset and changed location only after a candidate boundary', () => {
  const session = start();
  session.receive(Uint8Array.from([153, 40, 48, 138, 0x63, 42, 5, 62]));
  assert.deepEqual(replaySceneJournal(session.journal.snapshot(), [original], zones), {
    status: 'unknown',
    reason: 'incomplete',
  });
  session.receive(Uint8Array.from([167, 0, 1, 0]));
  const result = replaySceneJournal(session.journal.snapshot(), [original], zones);
  assert.equal(result.status, 'candidate');
  assert.deepEqual(result.locations, [{ ...original, id: 1342, rotation: 2 }]);
  session.disconnect();
  assert.deepEqual(replaySceneJournal(session.journal.snapshot(), [original], zones), {
    status: 'unknown',
    reason: 'journal-unavailable',
  });
});

test('rejects missing refreshes, unmatched levels and invalid baseline layers', () => {
  const session = start();
  session.receive(Uint8Array.from([167, 0, 1, 0]));
  assert.deepEqual(replaySceneJournal(session.journal.snapshot(), [original], zones), {
    status: 'unknown',
    reason: 'incomplete',
  });
  assert.deepEqual(
    replaySceneJournal(session.journal.snapshot(), [original], [{ ...zones[0], level: 1 }]),
    { status: 'unknown', reason: 'invalid' },
  );
  assert.deepEqual(
    replaySceneJournal(session.journal.snapshot(), [original, { ...original, id: 9 }], zones),
    { status: 'unknown', reason: 'invalid' },
  );
});
