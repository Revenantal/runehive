import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cubePartInfo, readPuzzle, solveButton } from '../../tools/headless-client/puzzle-cube.mjs';

const puzzle = {
  question: 'What colour is the Circle?',
  shapes: [
    { shape: 'Circle', colour: 'Blue' },
    { shape: 'Square', colour: 'Red' },
    { shape: 'Star', colour: 'Yellow' },
  ],
  buttons: [1, 2, 3],
  labels: [{ text: 'Red' }, { text: 'Blue' }, { text: 'Yellow' }],
};

test('chooses the observed matching colour or shape', () => {
  assert.equal(solveButton(puzzle), 2);
  assert.equal(
    solveButton({
      ...puzzle,
      question: 'Which shape is Red?',
      labels: [{ text: 'Circle' }, { text: 'Square' }, { text: 'Star' }],
    }),
    2,
  );
  assert.equal(cubePartInfo(3065).colour, 'Blue');
  assert.equal(cubePartInfo(3064), null);
});

test('refuses ambiguous models, duplicate labels and incomplete views', () => {
  assert.equal(
    solveButton({ ...puzzle, shapes: [...puzzle.shapes, { shape: 'Circle', colour: 'Red' }] }),
    null,
  );
  assert.equal(
    solveButton({ ...puzzle, labels: [{ text: 'Blue' }, { text: 'Blue' }, { text: 'Yellow' }] }),
    null,
  );
  assert.equal(readPuzzle({ status: 'known', main: { complete: false } }), null);
});
