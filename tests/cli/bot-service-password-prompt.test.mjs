import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { promptPassword } from '../../tools/bot-service/password-prompt.mjs';

function terminal() {
  const input = new EventEmitter();
  input.isTTY = true;
  input.isRaw = false;
  input.setRawMode = (value) => {
    input.isRaw = value;
  };
  input.resume = () => {};
  input.pause = () => {};
  let written = '';
  const output = {
    isTTY: true,
    write: (text) => {
      written += text;
    },
  };
  return { input, output, text: () => written };
}

test('reads terminal password without echoing and restores terminal mode', async () => {
  const tty = terminal();
  const result = promptPassword(tty);
  assert.equal(tty.input.isRaw, true);
  tty.input.emit('data', Buffer.from('abc\x7fd\r'));
  assert.equal(await result, 'abd');
  assert.equal(tty.input.isRaw, false);
  assert.equal(tty.text(), 'Password: \n');
});

test('cancellation, invalid input and missing tty fail without leaking input', async () => {
  const tty = terminal();
  const result = promptPassword(tty);
  tty.input.emit('data', Buffer.from('abc\x03'));
  await assert.rejects(result, { message: 'PASSWORD_PROMPT_CANCELLED' });
  assert.equal(tty.input.isRaw, false);
  assert.equal(tty.text(), 'Password: \n');
  assert.throws(() => promptPassword({ input: {}, output: {} }), {
    message: 'PASSWORD_TERMINAL_REQUIRED',
  });
  const invalid = terminal();
  const pending = promptPassword(invalid);
  invalid.input.emit('data', Buffer.from('a'.repeat(21)));
  await assert.rejects(pending, { message: 'INVALID_PASSWORD' });
});
