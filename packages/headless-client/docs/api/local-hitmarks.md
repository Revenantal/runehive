# `session.player.localHitmarks(after?)`

[API index](README.md)

Returns a bounded history of the local player's explicit hitmark fields from complete ordinary `PLAYER_INFO` updates. Each event has a session-local `seq`, raw `damage`, `type`, `health` and `totalHealth` bytes. Pass the last handled sequence as `after`; invalid cursors act as zero. At most 100 events are retained, with `missed` indicating an older event was dropped. `unknown` means no complete player update has been observed; `stale` means the session or player-update decoder lost continuity. Stale views retain earlier observations.

A hitmark is not proof of an attacker, an ongoing attack, or the cause of the reported damage. Zero damage can be reported. Health fields are the bytes from the hitmark, not necessarily exact skill levels. Absence of events does not establish safety or action completion. This read sends nothing, does not interrupt activity, and does not alter the durable action gate. Sealed scripts receive the same bounded view through periodic snapshots and may observe it later than the host.
