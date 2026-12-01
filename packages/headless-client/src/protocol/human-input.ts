import { CLIENT_PACKETS } from './client-packets.ts';

/** One decoded client packet from a human-driven graphical client, without its opcode cipher. */
export type HumanInputPacket = Readonly<{ opcode: number; payload: Uint8Array }>;

/**
 * The intent packets a human may send through the bot's session: walking, interacting with
 * locations, NPCs, objects, players and held items, backpack and interface buttons, dialogue,
 * public chat and closing a window. Housekeeping the graphical client emits on its own, the
 * developer console, reports, friend and ignore lists, private messages and appearance changes
 * are deliberately absent.
 */
const intentNames: ReadonlySet<string> = new Set([
  'MOVE_GAMECLICK',
  'MOVE_MINIMAPCLICK',
  'MOVE_OPCLICK',
  ...[1, 2, 3, 4, 5].flatMap((n) => [`OPLOC${n}`, `OPNPC${n}`, `OPOBJ${n}`, `OPPLAYER${n}`]),
  ...['OPLOCT', 'OPLOCU', 'OPNPCT', 'OPNPCU', 'OPOBJT', 'OPOBJU', 'OPPLAYERT', 'OPPLAYERU'],
  ...[1, 2, 3, 4, 5].map((n) => `OPHELD${n}`),
  'OPHELDT',
  'OPHELDU',
  ...[1, 2, 3, 4, 5].map((n) => `INV_BUTTON${n}`),
  'INV_BUTTOND',
  'IF_BUTTON',
  'RESUME_PAUSEBUTTON',
  'RESUME_P_COUNTDIALOG',
  'CLOSE_MODAL',
  'MESSAGE_PUBLIC',
  'CHAT_SETMODE',
]);
const intentOpcodes: ReadonlySet<number> = new Set(
  [...CLIENT_PACKETS].filter(([, definition]) => intentNames.has(definition.name)).map(([o]) => o),
);
/** The most walking waypoints the server reads from one click. */
const maximumWaypoints = 25;

/** Returns the protocol name of a client opcode, or null if it is not a client packet. */
export function clientPacketName(opcode: number): string | null {
  return CLIENT_PACKETS.get(opcode)?.name ?? null;
}

/** Whether an opcode is an intent packet a human may send; everything else is dropped. */
export function isHumanIntent(opcode: number): boolean {
  return intentOpcodes.has(opcode);
}

/** Checks the structure of one allowed packet; the server still decides what it means. */
export function validateHumanPacket(packet: HumanInputPacket): boolean {
  const definition = CLIENT_PACKETS.get(packet.opcode);
  if (!definition || !intentOpcodes.has(packet.opcode) || !(packet.payload instanceof Uint8Array))
    return false;
  const length = packet.payload.length;
  if (definition.length >= 0) return length === definition.length;
  if (definition.length !== -1 || length > 255) return false;
  switch (definition.name) {
    case 'MOVE_GAMECLICK':
    case 'MOVE_OPCLICK':
      return length >= 5 && (length - 5) % 2 === 0 && (length - 5) / 2 <= maximumWaypoints;
    case 'MOVE_MINIMAPCLICK':
      return length >= 19 && (length - 19) % 2 === 0 && (length - 19) / 2 <= maximumWaypoints;
    case 'MESSAGE_PUBLIC':
      return length >= 3 && length <= 120;
    default:
      return false;
  }
}

/** Frames one validated packet with the next opcode mask from the session's own cipher. */
export function encodeHumanPacket(
  cipher: Readonly<{ nextInt: number }>,
  packet: HumanInputPacket,
): Uint8Array {
  if (!validateHumanPacket(packet)) throw new RangeError('INVALID_HUMAN_PACKET');
  const prefix = (CLIENT_PACKETS.get(packet.opcode)?.length ?? 0) === -1 ? 1 : 0;
  const bytes = new Uint8Array(1 + prefix + packet.payload.length);
  bytes[0] = (packet.opcode + cipher.nextInt) & 255;
  if (prefix === 1) bytes[1] = packet.payload.length;
  bytes.set(packet.payload, 1 + prefix);
  return bytes;
}
