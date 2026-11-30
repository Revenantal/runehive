// Adapted from LostCity Client-TS src/io/Isaac.ts at 7d6ca61abda277cfed87d542e9e4aa3fe383b38d.
// Copyright (c) 2023-2026 Lost City; see ../../LOSTCITY-LICENSE.
/** Implements the Revision 274 packet opcode cipher. */
export class Isaac {
  count = 0;
  rsl = new Int32Array(256);
  mem = new Int32Array(256);
  a = 0;
  b = 0;
  c = 0;

  /** Initializes the cipher from the negotiated session seed. */
  constructor(seed: readonly number[]) {
    if (
      seed.length > 256 ||
      seed.some((value) => !Number.isInteger(value) || value < -2147483648 || value > 2147483647)
    )
      throw new RangeError('INVALID_ISAAC_SEED');
    for (let i = 0; i < seed.length; i++) {
      this.rsl[i] = seed[i] ?? 0;
    }
    this.init();
  }

  /** Returns the next opcode mask. */
  get nextInt() {
    if (this.count-- === 0) {
      this.isaac();
      this.count = 255;
    }
    return this.rsl[this.count] ?? 0;
  }

  /** Expands the session seed into the cipher state. */
  init() {
    let a = 0x9e3779b9,
      b = 0x9e3779b9,
      c = 0x9e3779b9,
      d = 0x9e3779b9,
      e = 0x9e3779b9,
      f = 0x9e3779b9,
      g = 0x9e3779b9,
      h = 0x9e3779b9;

    for (let i = 0; i < 4; i++) {
      a ^= b << 11;
      d += a;
      b += c;
      b ^= c >>> 2;
      e += b;
      c += d;
      c ^= d << 8;
      f += c;
      d += e;
      d ^= e >>> 16;
      g += d;
      e += f;
      e ^= f << 10;
      h += e;
      f += g;
      f ^= g >>> 4;
      a += f;
      g += h;
      g ^= h << 8;
      b += g;
      h += a;
      h ^= a >>> 9;
      c += h;
      a += b;
    }

    for (let i = 0; i < 256; i += 8) {
      a += this.rsl[i] ?? 0;
      b += this.rsl[i + 1] ?? 0;
      c += this.rsl[i + 2] ?? 0;
      d += this.rsl[i + 3] ?? 0;
      e += this.rsl[i + 4] ?? 0;
      f += this.rsl[i + 5] ?? 0;
      g += this.rsl[i + 6] ?? 0;
      h += this.rsl[i + 7] ?? 0;

      a ^= b << 11;
      d += a;
      b += c;
      b ^= c >>> 2;
      e += b;
      c += d;
      c ^= d << 8;
      f += c;
      d += e;
      d ^= e >>> 16;
      g += d;
      e += f;
      e ^= f << 10;
      h += e;
      f += g;
      f ^= g >>> 4;
      a += f;
      g += h;
      g ^= h << 8;
      b += g;
      h += a;
      h ^= a >>> 9;
      c += h;
      a += b;

      this.mem[i] = a;
      this.mem[i + 1] = b;
      this.mem[i + 2] = c;
      this.mem[i + 3] = d;
      this.mem[i + 4] = e;
      this.mem[i + 5] = f;
      this.mem[i + 6] = g;
      this.mem[i + 7] = h;
    }

    for (let i = 0; i < 256; i += 8) {
      a += this.mem[i] ?? 0;
      b += this.mem[i + 1] ?? 0;
      c += this.mem[i + 2] ?? 0;
      d += this.mem[i + 3] ?? 0;
      e += this.mem[i + 4] ?? 0;
      f += this.mem[i + 5] ?? 0;
      g += this.mem[i + 6] ?? 0;
      h += this.mem[i + 7] ?? 0;

      a ^= b << 11;
      d += a;
      b += c;
      b ^= c >>> 2;
      e += b;
      c += d;
      c ^= d << 8;
      f += c;
      d += e;
      d ^= e >>> 16;
      g += d;
      e += f;
      e ^= f << 10;
      h += e;
      f += g;
      f ^= g >>> 4;
      a += f;
      g += h;
      g ^= h << 8;
      b += g;
      h += a;
      h ^= a >>> 9;
      c += h;
      a += b;

      this.mem[i] = a;
      this.mem[i + 1] = b;
      this.mem[i + 2] = c;
      this.mem[i + 3] = d;
      this.mem[i + 4] = e;
      this.mem[i + 5] = f;
      this.mem[i + 6] = g;
      this.mem[i + 7] = h;
    }

    this.isaac();
    this.count = 256;
  }

  /** Advances the cipher state by one block. */
  isaac() {
    this.c++;
    this.b += this.c;

    for (let i = 0; i < 256; i++) {
      const x = this.mem[i] ?? 0;

      const mem = i & 3;
      if (mem === 0) {
        this.a ^= this.a << 13;
      } else if (mem === 1) {
        this.a ^= this.a >>> 6;
      } else if (mem === 2) {
        this.a ^= this.a << 2;
      } else if (mem === 3) {
        this.a ^= this.a >>> 16;
      }

      this.a += this.mem[(i + 128) & 0xff] ?? 0;

      let y;
      this.mem[i] = y = (this.mem[(x >>> 2) & 0xff] ?? 0) + this.a + this.b;
      this.rsl[i] = this.b = (this.mem[((y >>> 8) >>> 2) & 0xff] ?? 0) + x;
    }
  }
}
