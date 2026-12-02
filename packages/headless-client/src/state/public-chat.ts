// Based on tools/headless-experiment/public-chat-observer.mjs and the player update format in
// LostCity webclient at 7d6ca61abda277cfed87d542e9e4aa3fe383b38d; see LOSTCITY-LICENSE.
import { Bits } from '../protocol/bit-reader.ts';

/** An anonymous packed public-chat update from the local or a visible remote player. */
export type PackedPublicChat = Readonly<{
  source: 'local' | 'remote';
  colour: number;
  effect: number;
  rights: number;
  packed: Uint8Array;
}>;

/** Tracks visible player slots and extracts chat without interpreting sender identity. */
export class PublicChatTracker {
  private visible: number[] = [];
  private broken = false;

  /** Decodes a complete player update atomically; a lost slot history cannot be resumed. */
  apply(payload: Uint8Array): readonly PackedPublicChat[] | null {
    if (this.broken) return null;
    try {
      const bits = new Bits(payload, 'TRUNCATED_PLAYER_INFO');
      const updates: (number | null)[] = [];
      const next: number[] = [];
      const movement = (id: number | null, local: boolean): boolean => {
        if (bits.read(1) === 0) return true;
        const operation = bits.read(2);
        if (operation === 3 && !local) return false;
        if (operation === 0) updates.push(id);
        else {
          if (operation === 1) bits.read(3);
          else if (operation === 2) bits.read(6);
          else bits.read(17);
          if (bits.read(1) !== 0) updates.push(id);
        }
        return true;
      };
      movement(null, true);
      const count = bits.read(8);
      if (count > this.visible.length) throw new Error('PLAYER_VISIBILITY_OUT_OF_SYNC');
      for (let i = 0; i < count; i++) {
        const id = this.visible[i];
        if (id === undefined) throw new Error('PLAYER_VISIBILITY_OUT_OF_SYNC');
        if (movement(id, false)) next.push(id);
      }
      while (bits.remaining >= 11) {
        const id = bits.read(11);
        if (id === 2047) break;
        bits.read(11);
        if (bits.read(1) !== 0) updates.push(id);
        next.push(id);
      }
      let offset = bits.alignedByteOffset;
      const take = (length: number): Uint8Array => {
        if (offset + length > payload.length) throw new Error('TRUNCATED_PLAYER_INFO');
        const part = payload.subarray(offset, offset + length);
        offset += length;
        return part;
      };
      const byte = (): number => {
        const value = take(1)[0];
        if (value === undefined) throw new Error('TRUNCATED_PLAYER_INFO');
        return value;
      };
      const messages: PackedPublicChat[] = [];
      for (const id of updates) {
        let mask = byte();
        if ((mask & 0x80) !== 0) mask |= byte() << 8;
        if ((mask & ~0x7ff) !== 0) throw new Error('UNKNOWN_PLAYER_MASK');
        if ((mask & 1) !== 0) take(byte());
        if ((mask & 2) !== 0) take(3);
        if ((mask & 4) !== 0) take(2);
        if ((mask & 8) !== 0)
          while (byte() !== 10) {
            /* bounded by take */
          }
        if ((mask & 0x10) !== 0) take(4);
        if ((mask & 0x20) !== 0) take(4);
        if ((mask & 0x40) !== 0) {
          const colour = byte();
          const effect = byte();
          const rights = byte();
          const packed = Uint8Array.from(take(byte()));
          messages.push({
            source: id === null ? 'local' : 'remote',
            colour,
            effect,
            rights,
            packed,
          });
        }
        if ((mask & 0x100) !== 0) take(6);
        if ((mask & 0x200) !== 0) take(9);
        if ((mask & 0x400) !== 0) take(4);
      }
      if (offset !== payload.length) throw new Error('TRAILING_PLAYER_INFO');
      this.visible = next;
      return messages;
    } catch {
      this.broken = true;
      return null;
    }
  }
}
