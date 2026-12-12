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
  /** The sender's screen name from their appearance, or null when it was never observed. */
  sender: string | null;
}>;

/** Raw local hitmark fields from one complete player update. */
export type LocalHitmark = Readonly<{
  damage: number;
  type: number;
  health: number;
  totalHealth: number;
}>;

const NAME_LETTERS = '_abcdefghijklmnopqrstuvwxyz0123456789';

/** Decodes a base-37 account hash and formats it like the graphical client's screen name. */
function screenName(value: bigint): string | null {
  if (value <= 0n || value >= 6582952005840035281n || value % 37n === 0n) return null;
  const letters: string[] = [];
  let rest = value;
  while (rest !== 0n) {
    const next = rest / 37n;
    letters.unshift(NAME_LETTERS[Number(rest - next * 37n)] as string);
    rest = next;
  }
  const out = letters.map((letter, index) =>
    letter === '_'
      ? ' '
      : letters[index - 1] === '_' || index === 0
        ? letter.toUpperCase()
        : letter,
  );
  return out.join('');
}

/** Reads the display name from an appearance block, or null if the block is not well formed. */
function appearanceName(data: Uint8Array): string | null {
  try {
    let at = 2;
    const read = (): number => {
      const value = data[at++];
      if (value === undefined) throw new Error('TRUNCATED_APPEARANCE');
      return value;
    };
    if (data.length < 2) return null;
    for (let part = 0; part < 12; part++) {
      const high = read();
      if (high === 0) continue;
      const low = read();
      if (part === 0 && (high << 8) + low === 65535) {
        at += 2;
        break;
      }
    }
    at += 5 + 14;
    if (at + 8 > data.length) return null;
    let hash = 0n;
    for (let i = 0; i < 8; i++) hash = (hash << 8n) | BigInt(read());
    return screenName(hash);
  } catch {
    return null;
  }
}

/** Tracks visible player slots and extracts chat without interpreting sender identity. */
export class PublicChatTracker {
  private visible: number[] = [];
  /** Appearance names by slot, kept after a player leaves as the client caches appearances. */
  private readonly names = new Map<number, string>();
  private broken = false;
  private animationUpdate: Readonly<{
    sequence: number;
    animation: number | null;
    delay: number;
  }> | null = null;
  private animationSequence = 0;
  private movedInLastUpdate = false;
  private hitmarks: readonly LocalHitmark[] = [];

  /** Whether the last complete player update explicitly contained a local walk or run step. */
  get localMoved(): boolean {
    return !this.broken && this.movedInLastUpdate;
  }

  /** The latest explicit local animation instruction, not the client's current animation state. */
  get localAnimation(): Readonly<{
    sequence: number;
    animation: number | null;
    delay: number;
  }> | null {
    return this.broken || !this.animationUpdate ? null : { ...this.animationUpdate };
  }

  /** Hitmarks in the last complete update, without attributing their cause. */
  get localHitmarks(): readonly LocalHitmark[] {
    return this.broken ? [] : this.hitmarks.map((hitmark) => ({ ...hitmark }));
  }

  /** How many other players the last complete update left in view, or null if tracking was lost. */
  get visibleCount(): number | null {
    return this.broken ? null : this.visible.length;
  }

  /** Decodes a complete player update atomically; a lost slot history cannot be resumed. */
  apply(payload: Uint8Array): readonly PackedPublicChat[] | null {
    if (this.broken) return null;
    try {
      const bits = new Bits(payload, 'TRUNCATED_PLAYER_INFO');
      const updates: (number | null)[] = [];
      const next: number[] = [];
      let localMoved = false;
      const movement = (id: number | null, local: boolean): boolean => {
        if (bits.read(1) === 0) return true;
        const operation = bits.read(2);
        if (local && (operation === 1 || operation === 2)) localMoved = true;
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
      let animation: Readonly<{ animation: number | null; delay: number }> | null = null;
      const hitmarks: LocalHitmark[] = [];
      const hitmark = (id: number | null): void => {
        const fields = take(4);
        if (id === null)
          hitmarks.push({
            damage: fields[0] ?? 0,
            type: fields[1] ?? 0,
            health: fields[2] ?? 0,
            totalHealth: fields[3] ?? 0,
          });
      };
      const learned = new Map<number, string>();
      const nameOf = (id: number | null): string | null =>
        learned.get(id ?? -1) ?? this.names.get(id ?? -1) ?? null;
      for (const id of updates) {
        let mask = byte();
        if ((mask & 0x80) !== 0) mask |= byte() << 8;
        if ((mask & ~0x7ff) !== 0) throw new Error('UNKNOWN_PLAYER_MASK');
        if ((mask & 1) !== 0) {
          const name = appearanceName(take(byte()));
          if (name !== null) learned.set(id ?? -1, name);
        }
        if ((mask & 2) !== 0) {
          const fields = take(3);
          const value = ((fields[0] ?? 0) << 8) | (fields[1] ?? 0);
          if (id === null)
            animation = { animation: value === 65535 ? null : value, delay: fields[2] ?? 0 };
        }
        if ((mask & 4) !== 0) take(2);
        if ((mask & 8) !== 0)
          while (byte() !== 10) {
            /* bounded by take */
          }
        if ((mask & 0x10) !== 0) hitmark(id);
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
            sender: nameOf(id),
          });
        }
        if ((mask & 0x100) !== 0) take(6);
        if ((mask & 0x200) !== 0) take(9);
        if ((mask & 0x400) !== 0) hitmark(id);
      }
      if (offset !== payload.length) throw new Error('TRAILING_PLAYER_INFO');
      this.hitmarks = hitmarks;
      this.visible = next;
      this.movedInLastUpdate = localMoved;
      if (animation) this.animationUpdate = { sequence: ++this.animationSequence, ...animation };
      for (const [id, name] of learned) this.names.set(id, name);
      return messages;
    } catch {
      this.broken = true;
      return null;
    }
  }
}
