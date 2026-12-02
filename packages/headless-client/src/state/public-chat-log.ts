import { unpackWord } from '../protocol/word-pack.ts';
import type { Freshness } from './evidence.ts';
import { PublicChatTracker } from './public-chat.ts';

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

/** Keeps the latest 100 public chat lines the client would display. */
export class PublicChatLog {
  private readonly tracker = new PublicChatTracker();
  private readonly lines: ObservedPublicChat[] = [];
  private count = 0;
  private seen = false;
  private stale = false;
  private readonly limit = 100;

  /** Applies one complete player-info payload; a protocol loss makes the log stale. */
  apply(payload: Uint8Array): void {
    const chats = this.tracker.apply(payload);
    if (chats === null) {
      this.stale = true;
      return;
    }
    this.seen = true;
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
