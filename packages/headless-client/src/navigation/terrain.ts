// Adapted from the Runehive terrain experiment and the pinned LostCity client map format.
// Client reference: 7d6ca61abda277cfed87d542e9e4aa3fe383b38d; see ../../LOSTCITY-LICENSE.
const side = 64;
const planeSize = side * side;
const totalTiles = 4 * planeSize;

/** Decodes the terrain flags of a single region from a verified client archive. */
export function decodeTerrain(data: Uint8Array): Uint8Array {
  const flags = new Uint8Array(totalTiles);
  let offset = 0;
  /** Reads one byte, rejecting an incomplete archive rather than guessing. */
  function byte(): number {
    const value = data[offset++];
    if (value === undefined) throw new Error('TRUNCATED_TERRAIN');
    return value;
  }
  for (let tile = 0; tile < totalTiles; tile++) {
    while (true) {
      const opcode = byte();
      if (opcode === 0) break;
      if (opcode === 1) {
        byte();
        break;
      }
      if (opcode <= 49) byte();
      else if (opcode <= 81) flags[tile] = opcode - 49;
    }
  }
  if (offset !== data.length) throw new Error('TRAILING_TERRAIN');
  return flags;
}

/** Resolves ground collision flags, including the client's link-below rule. */
export function terrainGroundBlocks(flags: Uint8Array): Uint8Array {
  if (!(flags instanceof Uint8Array) || flags.length !== totalTiles)
    throw new Error('INVALID_TERRAIN_FLAGS');
  const blocks = new Uint8Array(totalTiles);
  for (let level = 0; level < 4; level++) {
    for (let tile = 0; tile < planeSize; tile++) {
      if (((flags[level * planeSize + tile] ?? 0) & 1) === 0) continue;
      const effectiveLevel = level - (((flags[planeSize + tile] ?? 0) & 2) !== 0 ? 1 : 0);
      if (effectiveLevel >= 0) blocks[effectiveLevel * planeSize + tile] = 1;
    }
  }
  return blocks;
}
