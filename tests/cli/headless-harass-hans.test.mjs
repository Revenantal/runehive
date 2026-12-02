import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from '../../tools/headless-client/scripts/dialogue/harass-hans.mjs';
import { parseBotArguments } from '../../tools/headless-client/bot-arguments.mjs';
import { scriptNames } from '../../tools/headless-client/script-catalogue.mjs';

const hans = {
  index: 3,
  type: 9,
  name: 'Hans',
  tile: { x: 3200, z: 3205, level: 0 },
  options: [{ number: 1, label: 'Talk-to' }],
};

/** A scripted player: `pages` are the dialogue pages shown in order after each talk. */
function fakePlayer({ npcs = [hans], pages = [] } = {}) {
  const calls = [];
  let pageIndex = -1;
  const player = {
    calls,
    position: () => ({ status: 'known', tile: { x: 3200, z: 3200, level: 0 } }),
    npcs: () => ({ status: 'known', npcs }),
    dialogue: () => ({
      status: 'known',
      page:
        pageIndex >= 0 && pageIndex < pages.length
          ? { page: pageIndex, ...pages[pageIndex] }
          : null,
    }),
    talkTo: async (npc) => {
      calls.push(['talk', npc.name]);
      pageIndex = 0;
      return { status: 'completed', reason: 'dialogue-opened', requestSent: true };
    },
    continueDialogue: async () => {
      calls.push(['continue']);
      pageIndex++;
      return { status: 'completed', reason: 'dialogue-advanced', requestSent: true };
    },
    chooseDialogue: async (number) => {
      calls.push(['choose', number]);
      pageIndex++;
      return { status: 'completed', reason: 'dialogue-advanced', requestSent: true };
    },
  };
  return player;
}

const quick = { after: 60, retry: 20, look: 10 };
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('waits while Hans is not in range and does not talk to anyone else', async () => {
  const far = { ...hans, tile: { ...hans.tile, z: 3300 } };
  const other = { ...hans, name: 'Cook', index: 4 };
  const player = fakePlayer({ npcs: [far, other] });
  const stop = new AbortController();
  const running = run(player, stop.signal, quick);
  await pause(80);
  stop.abort();
  await running;
  assert.deepEqual(player.calls, []);
});

test('talks to Hans, reads the conversation, waits, then repeats', async () => {
  const player = fakePlayer({
    pages: [
      { choices: null, canContinue: true },
      {
        choices: [
          { number: 1, text: 'a' },
          { number: 2, text: 'b' },
        ],
        canContinue: false,
      },
      { choices: null, canContinue: true },
    ],
  });
  const stop = new AbortController();
  const running = run(player, stop.signal, { ...quick, after: 150 });
  await pause(60);
  assert.deepEqual(player.calls, [['talk', 'Hans'], ['continue'], ['choose', 1], ['continue']]);
  await pause(250);
  stop.abort();
  await running;
  assert.ok(player.calls.filter((call) => call[0] === 'talk').length >= 2);
});

test('retries soon, not after the long pause, when a talk is not completed', async () => {
  const player = fakePlayer();
  let talks = 0;
  player.talkTo = async () => (talks++, { status: 'unknown', reason: 'no-response-observed' });
  const stop = new AbortController();
  const running = run(player, stop.signal, { ...quick, after: 5000 });
  await pause(120);
  stop.abort();
  await running;
  assert.ok(talks >= 3);
});

test('is a committed sample selectable via --script', () => {
  assert.ok(scriptNames.includes('dialogue/harass-hans.mjs'));
  assert.equal(
    parseBotArguments(['--script', 'dialogue/harass-hans.mjs']).script,
    'dialogue/harass-hans.mjs',
  );
  assert.throws(
    () =>
      parseBotArguments(['--script', 'dialogue/harass-hans.mjs', '--script', 'skilling/tree.mjs']),
    /INVALID_BOT_ARGUMENTS/,
  );
});
