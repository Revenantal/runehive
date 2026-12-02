import test from 'node:test';
import assert from 'node:assert/strict';
import { parseControlRequest } from '../../tools/bot-service/control-requests.mjs';

test('accepts only versioned known control commands', () => {
  assert.deepEqual(parseControlRequest({ version: 1, command: 'list' }), {
    version: 1,
    command: 'list',
  });
  assert.deepEqual(parseControlRequest({ version: 1, command: 'bot-stop', name: 'Example' }), {
    version: 1,
    command: 'bot-stop',
    name: 'Example',
  });
  assert.deepEqual(
    parseControlRequest({ version: 1, command: 'bot-start', name: 'Example', password: 'sample' }),
    { version: 1, command: 'bot-start', name: 'Example', password: 'sample' },
  );
});

test('rejects malformed, extra and secret-bearing fields without echoing them', () => {
  for (const value of [
    null,
    [],
    { version: 2, command: 'list' },
    { version: 1, command: 'list', password: 'sample' },
    { version: 1, command: 'bot-start', name: ' Example', password: 'sample' },
    { version: 1, command: 'bot-start', name: 'Example', password: '\n' },
    { version: 1, command: 'bot-stop', name: 'Example', password: 'sample' },
    { version: 1, command: 'unknown' },
  ]) {
    assert.throws(() => parseControlRequest(value), { message: 'INVALID_CONTROL_REQUEST' });
  }
});
