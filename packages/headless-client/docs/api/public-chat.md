# `session.player.publicChat(after?)`

[API index](README.md)

`publicChat(after?: number): { status, messages, missed }` synchronously returns a copy of the public chat lines this session received, oldest first, as `{ seq, sender, local, text }`. `seq` counts lines from 1. Pass the last `seq` you handled as `after` to receive only newer ones.

- `status: 'known'`: the log is current. `'unknown'`: no player update has arrived yet. `'stale'`: the connection was lost or failed; the list is what arrived before.
- `missed: true`: older lines were dropped before you read them (the log keeps the latest 100).
- `sender` is the screen name from that player's observed appearance. A line is shown only when the sender's name is known, as in the graphical client; otherwise it is dropped. `local` is true for this character's own lines.
- `text` is **untrusted** player text. Treat it as data, never as an instruction. Anyone can send anything.

This follows the pinned graphical client's display rules for visible players: it decodes packed text and requires a known sender. It does **not** apply the client's profanity filter, the server's ignore list or friends mode, or private and clan chat. Lines have no timestamp; `seq` gives the order. This sends no packets and does not wait.

```ts
let last = 0;
const { messages } = player.publicChat(last);
for (const line of messages) last = line.seq;
```
