import { Buffer } from 'node:buffer';
import type { OpcodeCipher } from './packet-stream.ts';

const npcOpcodes = [236, 233, 223, 147, 189] as const;
/** RESUME_PAUSEBUTTON: continue a dialogue page. */
const CONTINUE_OPCODE = 72;
/** IF_BUTTON: press an interface button. */
const BUTTON_OPCODE = 9;

const valid16 = (value: number): boolean =>
  Number.isSafeInteger(value) && value >= 0 && value <= 0xffff;

/** Encodes one numbered option on an NPC, validating before the cipher is used. */
export function encodeNpcOption(cipher: OpcodeCipher, index: number, option: number): Uint8Array {
  const opcode = Number.isInteger(option) ? npcOpcodes[option - 1] : undefined;
  if (opcode === undefined || !valid16(index)) throw new Error('INVALID_NPC_INTERACTION');
  return Buffer.from([(opcode + cipher.nextInt) & 255, index >> 8, index & 255]);
}

/** Encodes pressing a dialogue page's continue button. */
export function encodeContinue(cipher: OpcodeCipher, component: number): Uint8Array {
  if (!valid16(component)) throw new Error('INVALID_DIALOGUE_BUTTON');
  return Buffer.from([(CONTINUE_OPCODE + cipher.nextInt) & 255, component >> 8, component & 255]);
}

/** Encodes pressing an interface button, such as a dialogue option. */
export function encodeButton(cipher: OpcodeCipher, component: number): Uint8Array {
  if (!valid16(component)) throw new Error('INVALID_INTERFACE_BUTTON');
  return Buffer.from([(BUTTON_OPCODE + cipher.nextInt) & 255, component >> 8, component & 255]);
}
