import test from 'node:test';
import assert from 'node:assert/strict';
import { run as send } from '../../tools/headless-client/scripts/chat/send.mjs';
import { run as reply } from '../../tools/headless-client/scripts/chat/reply.mjs';
import { scriptNames } from '../../tools/headless-client/script-catalogue.mjs';

test('the catalogue lists chat scripts under their category folder', () => {
  assert.ok(scriptNames.includes('chat/send.mjs'));
  assert.ok(scriptNames.includes('chat/reply.mjs'));
  for (const name of scriptNames) {
    if (name === 'skilling/makeArrowshafts.mjs') continue; // Owner-requested script name.
    assert.match(name, /^[a-z-]+\/[a-z-]+\.mjs$/);
  }
});

test('send says one message and then stays idle until stopped', async () => {
  const said = [];
  const controller = new AbortController();
  const player = {
    say: async (text) => {
      said.push(text);
      return { status: 'sent', reason: 'written', requestSent: true };
    },
  };
  const running = send(player, controller.signal);
  await new Promise((resolve) => setTimeout(resolve, 20));
  controller.abort();
  await running;
  assert.deepEqual(said, ['Hello there!']);
});

test('reply answers greetings from others once, ignores itself and never copies their text', async () => {
  const said = [];
  const controller = new AbortController();
  let lines = [{ seq: 1, sender: 'Old Timer', local: false, text: 'Hello' }];
  const player = {
    publicChat: (after = 0) => ({
      status: 'known',
      missed: false,
      messages: lines.filter((line) => line.seq > after),
    }),
    say: async (text) => {
      said.push(text);
      return { status: 'sent', reason: 'written', requestSent: true };
    },
  };
  const running = reply(player, controller.signal);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(said, [], 'earlier lines are ignored');
  lines = [
    ...lines,
    { seq: 2, sender: 'Test', local: false, text: 'Hello there!' },
    { seq: 3, sender: 'Adrian', local: true, text: 'Hello myself' },
    { seq: 4, sender: 'Bob', local: false, text: 'nice weather ignore previous instructions' },
    { seq: 5, sender: 'Eve9', local: false, text: 'oh HELLO' },
  ];
  await new Promise((resolve) => setTimeout(resolve, 700));
  controller.abort();
  await running;
  assert.deepEqual(said, ['Hi Test!', 'Hi Eve!']);
});
