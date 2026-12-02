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
