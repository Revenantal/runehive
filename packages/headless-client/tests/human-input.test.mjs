import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLIENT_PACKETS } from '../src/protocol/client-packets.ts';
import {
  clientPacketName,
  encodeHumanPacket,
  isHumanIntent,
  validateHumanPacket,
} from '../src/protocol/human-input.ts';

const opcodeOf = (name) =>
  [...CLIENT_PACKETS].find(([, definition]) => definition.name === name)?.[0];

test('the client table covers every engine packet', () => {
  assert.equal(CLIENT_PACKETS.size, 82);
  assert.equal(clientPacketName(207), 'MOVE_GAMECLICK');
  assert.equal(clientPacketName(999), null);
});

test('only intent packets are allowed; housekeeping, console and social packets are not', () => {
  for (const name of [
    'MOVE_GAMECLICK',
    'OPLOC1',
    'OPNPC3',
    'OPHELDU',
    'INV_BUTTON2',
    'IF_BUTTON',
    'RESUME_PAUSEBUTTON',
    'CLOSE_MODAL',
    'MESSAGE_PUBLIC',
  ])
    assert.equal(isHumanIntent(opcodeOf(name)), true, name);
  for (const name of [
    'NO_TIMEOUT',
    'IDLE_TIMER',
    'EVENT_MOUSE_MOVE',
    'EVENT_CAMERA_POSITION',
    'ANTICHEAT_OPLOGIC1',
    'MAP_BUILD_COMPLETE',
    'CLIENT_CHEAT',
    'REPORT_ABUSE',
    'MESSAGE_PRIVATE',
    'FRIENDLIST_ADD',
    'IGNORELIST_ADD',
    'IDK_SAVEDESIGN',
    'TUT_CLICKSIDE',
  ])
    assert.equal(isHumanIntent(opcodeOf(name)), false, name);
});

test('walking clicks need whole waypoint pairs within the server limit', () => {
  const game = opcodeOf('MOVE_GAMECLICK');
  const minimap = opcodeOf('MOVE_MINIMAPCLICK');
  const ok = (opcode, length) => validateHumanPacket({ opcode, payload: new Uint8Array(length) });
  assert.equal(ok(game, 5), true);
  assert.equal(ok(game, 5 + 2 * 25), true);
  assert.equal(ok(game, 4), false);
  assert.equal(ok(game, 6), false);
  assert.equal(ok(game, 5 + 2 * 26), false);
  assert.equal(ok(minimap, 19), true);
  assert.equal(ok(minimap, 18), false);
  assert.equal(ok(minimap, 20), false);
});

test('fixed packets need their exact length and chat a bounded size', () => {
  const loc = opcodeOf('OPLOC1');
  assert.equal(validateHumanPacket({ opcode: loc, payload: new Uint8Array(6) }), true);
  assert.equal(validateHumanPacket({ opcode: loc, payload: new Uint8Array(5) }), false);
  const chat = opcodeOf('MESSAGE_PUBLIC');
  assert.equal(validateHumanPacket({ opcode: chat, payload: new Uint8Array(2) }), false);
  assert.equal(validateHumanPacket({ opcode: chat, payload: new Uint8Array(20) }), true);
  assert.equal(validateHumanPacket({ opcode: chat, payload: new Uint8Array(121) }), false);
  assert.equal(
    validateHumanPacket({ opcode: opcodeOf('CLIENT_CHEAT'), payload: new Uint8Array(3) }),
    false,
  );
  assert.equal(validateHumanPacket({ opcode: loc, payload: [1, 2, 3, 4, 5, 6] }), false);
});

test('encoding applies the session cipher once per packet and prefixes variable lengths', () => {
  const values = [10, 20];
  const cipher = {
    get nextInt() {
      return values.shift();
    },
  };
  const walk = encodeHumanPacket(cipher, {
    opcode: opcodeOf('MOVE_GAMECLICK'),
    payload: Uint8Array.of(0, 1, 2, 3, 4),
  });
  assert.deepEqual([...walk], [(207 + 10) & 255, 5, 0, 1, 2, 3, 4]);
  const close = encodeHumanPacket(cipher, {
    opcode: opcodeOf('CLOSE_MODAL'),
    payload: new Uint8Array(0),
  });
  assert.deepEqual([...close], [(51 + 20) & 255]);
  assert.throws(
    () =>
      encodeHumanPacket(
        { nextInt: 0 },
        { opcode: opcodeOf('CLIENT_CHEAT'), payload: new Uint8Array(1) },
      ),
    /INVALID_HUMAN_PACKET/,
  );
});
