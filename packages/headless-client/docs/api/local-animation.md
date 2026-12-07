# `session.player.localAnimation()`

[API index](README.md)

Returns the most recent explicit local-player animation instruction received in an ordinary `PLAYER_INFO` update:

```ts
const view = player.localAnimation();
// { status: 'known', instruction: { sequence: 1, animation: 867, delay: 0 } }
```

The numeric animation ID is observed protocol data, not an interpretation or a game-mechanic label. `sequence` increments for each local animation instruction; `delay` is the client delay from that instruction. A `null` animation means the server explicitly instructed the client to clear its primary animation. `unknown` means no instruction has been observed, and `stale` means the session or player-update decoder lost continuity. `instruction` is `null` until an instruction is observed; stale views may retain the last observed instruction.

**This is not the character's current animation or an idle signal.** The graphical client advances and ends sequences locally, and an animation can end while a server activity remains in progress. Silence, an explicit clear, or a previous animation ID does not establish that a game action completed or stopped. Combine observations with other evidence and preserve uncertain outcomes.
