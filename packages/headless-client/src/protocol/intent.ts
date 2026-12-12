import { Buffer } from 'node:buffer';
import type { OpcodeCipher } from './packet-stream.ts';

const npcOpcodes = [236, 233, 223, 147, 189] as const;
/** RESUME_PAUSEBUTTON: continue a dialogue page. */
const CONTINUE_OPCODE = 72;
/** IF_BUTTON: press an interface button. */
const BUTTON_OPCODE = 9;
/** RESUME_P_COUNTDIALOG: submit the entered count as a signed 32-bit integer. */
const COUNT_DIALOG_OPCODE = 102;
const heldOpcodes = [185, 2, 123, 216, 42] as const;
const inventoryButtonOpcodes = [74, 82, 239, 179, 46] as const;

const valid16 = (value: number): boolean =>
  Number.isSafeInteger(value) && value >= 0 && value <= 0xffff;

/** Encodes a positive count for the client's count-dialog response. */
export function encodeCountDialog(cipher: OpcodeCipher, count: number): Uint8Array {
  if (!Number.isSafeInteger(count) || count < 1 || count > 0x7fffffff)
    throw new Error('INVALID_COUNT_DIALOG_VALUE');
  const bytes = Buffer.alloc(5);
  bytes[0] = (COUNT_DIALOG_OPCODE + cipher.nextInt) & 255;
  bytes.writeInt32BE(count, 1);
  return bytes;
}

/** Encodes one numbered option on an NPC, validating before the cipher is used. */
export function encodeNpcOption(cipher: OpcodeCipher, index: number, option: number): Uint8Array {
  const opcode = Number.isInteger(option) ? npcOpcodes[option - 1] : undefined;
  if (opcode === undefined || !valid16(index)) throw new Error('INVALID_NPC_INTERACTION');
  return Buffer.from([(opcode + cipher.nextInt) & 255, index >> 8, index & 255]);
}

/** Encodes an item option in the backpack with the client's field order. */
export function encodeHeldOption(
  cipher: OpcodeCipher,
  item: number,
  slot: number,
  component: number,
  option: number,
): Uint8Array {
  const opcode = Number.isInteger(option) ? heldOpcodes[option - 1] : undefined;
  if (opcode === undefined || !valid16(item) || !valid16(slot) || !valid16(component))
    throw new Error('INVALID_ITEM_ACTION');
  return Buffer.from([
    (opcode + cipher.nextInt) & 255,
    item >> 8,
    item & 255,
    slot >> 8,
    slot & 255,
    component >> 8,
    component & 255,
  ]);
}

/** Encodes a component-defined item-grid option in ordinary-client field order. */
export function encodeInventoryButton(
  cipher: OpcodeCipher,
  item: number,
  slot: number,
  component: number,
  option: number,
): Uint8Array {
  const opcode = Number.isInteger(option) ? inventoryButtonOpcodes[option - 1] : undefined;
  if (opcode === undefined || !valid16(item) || !valid16(slot) || !valid16(component))
    throw new Error('INVALID_INVENTORY_BUTTON');
  return Buffer.from([
    (opcode + cipher.nextInt) & 255,
    item >> 8,
    item & 255,
    slot >> 8,
    slot & 255,
    component >> 8,
    component & 255,
  ]);
}

/** Encodes using one observed backpack item on another in ordinary-client field order. */
export function encodeHeldUse(
  cipher: OpcodeCipher,
  source: Readonly<{ item: number; slot: number }>,
  target: Readonly<{ item: number; slot: number }>,
  component: number,
): Uint8Array {
  if (
    !source ||
    !target ||
    !valid16(source.item) ||
    !valid16(source.slot) ||
    !valid16(target.item) ||
    !valid16(target.slot) ||
    !valid16(component) ||
    source.slot === target.slot
  )
    throw new Error('INVALID_ITEM_USE');
  const words = [target.item, target.slot, component, source.item, source.slot, component];
  return Buffer.from([
    (136 + cipher.nextInt) & 255,
    ...words.flatMap((word) => [word >> 8, word & 255]),
  ]);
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
