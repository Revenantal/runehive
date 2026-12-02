# `session.player.say(text, signal)`

[API index](README.md)

`say(text: string, signal: AbortSignal): Promise<{ status: 'sent' | 'unknown', reason, requestSent }>` sends one public chat message as an ordinary player does, with the default colour and effect. It exists only when the host granted chat; the bot service grants it.

- `text` must be 1–80 characters from the client's chat alphabet (letters, digits, space and `! ? . , : ; ( ) - & * \ ' @ # + = £ $ % " [ ]`). Anything else is refused before anything is sent, with `reason: 'invalid-text'` and `requestSent: false`, rather than being changed into something else.
- One message every 1.2 seconds per session. A sooner call returns `reason: 'rate-limited'` with `requestSent: false`; wait and call again.
- `sent` means the message was written to the connection. It is **not** proof that anyone saw it: the server may drop it, and the character's own line does not come back. Another player's character shows it only if they are in view. `unknown` with `requestSent: true` means the write failed and the session is closed. `reason: 'session-busy'` means another write was in progress, so nothing was sent.
- Do not copy untrusted text from other players into what you say.

```ts
await player.say('Hello there!', signal);
```
