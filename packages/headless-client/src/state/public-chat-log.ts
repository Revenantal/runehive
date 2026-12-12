import { unpackWord } from '../protocol/word-pack.ts';
import type { Freshness } from './evidence.ts';
import { PublicChatTracker } from './public-chat.ts';
import type { LocalHitmark } from './public-chat.ts';

/** One public chat line the graphical client would have shown, as untrusted data. */
export type ObservedPublicChat = Readonly<{
  seq: number;
  /** The sender's screen name from their observed appearance. */
  sender: string;
  /** True when this character spoke. */
  local: boolean;
  /** Decoded text. The client's profanity filter is not applied. */
  text: string;
}>;
/** Recent public chat after a sequence number; `missed` means older lines were dropped. */
export type PublicChatView = Readonly<{
  status: Freshness;
  messages: readonly ObservedPublicChat[];
  missed: boolean;
}>;

/** Local hitmarks from complete updates, with bounded history and gap indication. */
export type LocalHitmarksView = Readonly<{
  status: Freshness;
  events: readonly (LocalHitmark & Readonly<{ seq: number }>)[];
  missed: boolean;
}>;

/** An explicit local animation instruction, not a current activity or idle determination. */
export type LocalAnimationView = Readonly<{
  status: Freshness;
  instruction: Readonly<{ sequence: number; animation: number | null; delay: number }> | null;
}>;

/** Conservative idle observation from the latest complete local-player update. */
export type IdleView =
  | Readonly<{ status: 'known'; idle: false; evidence: 'movement-step' }>
  | Readonly<{ status: 'unknown' | 'stale' }>;

/** Keeps the latest 100 public chat lines the client would display. */
export class PublicChatLog {
  private readonly tracker = new PublicChatTracker();
  private readonly lines: ObservedPublicChat[] = [];
  private count = 0;
  private readonly hitmarks: (LocalHitmark & Readonly<{ seq: number }>)[] = [];
  private hitmarkCount = 0;
  private seen = false;
  private stale = false;
  private readonly limit = 100;
  private lastAnimation: LocalAnimationView['instruction'] = null;
  private movementObservedAt: number | null = null;
  private lastClock: number | null = null;
  private readonly now: () => number | null;

  /** Uses a host-owned monotonic clock solely to expire movement evidence. */
  constructor(now: () => number | null = () => null) {
    this.now = now;
  }

  /** Reads the clock conservatively if it is unavailable or invalid. */
  private clock(): number | null {
    try {
      const value = this.now();
      if (
        value === null ||
        !Number.isFinite(value) ||
        (this.lastClock !== null && value < this.lastClock)
      )
        return null;
      this.lastClock = value;
      return value;
    } catch {
      return null;
    }
  }

  /** Applies one complete player-info payload; a protocol loss makes the log stale. */
  apply(payload: Uint8Array): void {
    const chats = this.tracker.apply(payload);
    if (chats === null) {
      this.stale = true;
      return;
    }
    this.seen = true;
    this.movementObservedAt = this.tracker.localMoved ? this.clock() : null;
    this.lastAnimation = this.tracker.localAnimation;
    for (const hitmark of this.tracker.localHitmarks) {
      this.hitmarks.push({ seq: ++this.hitmarkCount, ...hitmark });
      if (this.hitmarks.length > this.limit) this.hitmarks.shift();
    }
    for (const chat of chats) {
      // The client shows nothing without a known sender, and does not display its own text-less updates.
      if (chat.sender === null) continue;
      const text = unpackWord(chat.packed);
      if (text === null) continue;
      this.lines.push({
        seq: ++this.count,
        sender: chat.sender,
        local: chat.source === 'local',
        text,
      });
      if (this.lines.length > this.limit) this.lines.shift();
    }
  }

  /** Marks the log as no longer current after disconnect or protocol failure. */
  invalidate(): void {
    this.stale = true;
  }

  /** Reports observed movement; no movement or animation instruction proves idle. */
  isIdle(): IdleView {
    if (this.stale) return { status: 'stale' };
    const now = this.clock();
    const age =
      now !== null && this.movementObservedAt !== null ? now - this.movementObservedAt : -1;
    // A tick-sized freshness window only expires evidence. It never proves idle or ends an action.
    if (age < 0 || age >= 600) {
      this.movementObservedAt = null;
      return { status: 'unknown' };
    }
    return this.seen && this.tracker.localMoved
      ? { status: 'known', idle: false, evidence: 'movement-step' }
      : { status: 'unknown' };
  }

  /** Returns the last explicit animation instruction; absence is not evidence of idleness. */
  animation(): LocalAnimationView {
    return {
      status: this.stale ? 'stale' : this.lastAnimation ? 'known' : 'unknown',
      instruction: this.lastAnimation ? { ...this.lastAnimation } : null,
    };
  }

  /** Returns local hitmark observations after a sequence number. */
  localHitmarks(after: number): LocalHitmarksView {
    const first = this.hitmarks[0];
    return {
      status: this.stale ? 'stale' : this.seen ? 'known' : 'unknown',
      events: this.hitmarks.filter((event) => event.seq > after).map((event) => ({ ...event })),
      missed: first !== undefined && first.seq > after + 1,
    };
  }

  /** Returns copies of the lines after a sequence number with their freshness. */
  view(after: number): PublicChatView {
    const first = this.lines[0];
    const missed = first !== undefined && first.seq > after + 1;
    return {
      status: this.stale ? 'stale' : this.seen ? 'known' : 'unknown',
      messages: this.lines.filter((line) => line.seq > after).map((line) => ({ ...line })),
      missed,
    };
  }
}
