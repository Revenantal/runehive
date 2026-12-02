// Adapted from LostCity webclient src/wordfilter/WordPack.ts at
// 7d6ca61abda277cfed87d542e9e4aa3fe383b38d. See packages/headless-client/LOSTCITY-LICENSE.
const characters = [
  ' ',
  'e',
  't',
  'a',
  'o',
  'i',
  'h',
  'n',
  's',
  'r',
  'd',
  'l',
  'u',
  'm',
  'w',
  'c',
  'y',
  'f',
  'g',
  'p',
  'b',
  'v',
  'k',
  'x',
  'j',
  'q',
  'z',
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  ' ',
  '!',
  '?',
  '.',
  ',',
  ':',
  ';',
  '(',
  ')',
  '-',
  '&',
  '*',
  '\\',
  "'",
  '@',
  '#',
  '+',
  '=',
  '£',
  '$',
  '%',
  '"',
  '[',
  ']',
] as const;

/** Decodes client-packed text; null denotes an invalid code or incomplete trailing character. */
export function unpackWord(bytes: Uint8Array): string | null {
  const result: string[] = [];
  let carry = -1;
  for (const value of bytes) {
    if (result.length >= 100) break;
    for (const nibble of [value >> 4, value & 15]) {
      if (carry < 0 && nibble >= 13) {
        carry = nibble;
        continue;
      }
      const index = carry < 0 ? nibble : (carry << 4) + nibble - 195;
      carry = -1;
      const character = characters[index];
      if (character === undefined) return null;
      result.push(character);
    }
  }
  if (carry !== -1) return null;
  let uppercase = true;
  for (let index = 0; index < result.length; index++) {
    const character = result[index];
    if (character === undefined) return null;
    if (uppercase && character >= 'a' && character <= 'z') {
      result[index] = character.toUpperCase();
      uppercase = false;
    }
    if (character === '.' || character === '!') uppercase = true;
  }
  return result.join('');
}

/** The longest public message the client sends, in characters. */
export const maxPublicMessageLength = 80;

/**
 * Packs text the way the pinned client does for public chat. Unlike the client, which turns an
 * unsupported character into a space, this refuses it so a script never sends something else.
 */
export function packWord(text: string): Uint8Array {
  if (typeof text !== 'string' || text.length === 0 || text.length > maxPublicMessageLength)
    throw new RangeError('INVALID_CHAT_TEXT');
  const bytes: number[] = [];
  let carry = -1;
  for (const character of text.toLowerCase()) {
    const index = characters.indexOf(character as (typeof characters)[number]);
    if (index < 0) throw new RangeError('INVALID_CHAT_TEXT');
    const code = index > 12 ? index + 195 : index;
    if (carry === -1) {
      if (code < 13) carry = code;
      else bytes.push(code);
    } else if (code < 13) {
      bytes.push((carry << 4) + code);
      carry = -1;
    } else {
      bytes.push((carry << 4) + (code >> 4));
      carry = code & 15;
    }
  }
  if (carry !== -1) bytes.push(carry << 4);
  return Uint8Array.from(bytes);
}
