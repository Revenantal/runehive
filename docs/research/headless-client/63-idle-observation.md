# Conservative idle observation

[Experiment index](README.md)

**Date:** 2026-12-07. Remote world revision was not independently established. The test character was an ordinary player; the service was started with dev/debug/grant controls enabled, but this probe sent no grant.

The client decodes local-player walk and run steps from complete `PLAYER_INFO` updates. The initial `player.isIdle()` reports `{ status: 'known', idle: false, evidence: 'movement-step' }` only when the latest complete player update contained such a step. It otherwise reports unknown (or stale after lost continuity). The result describes that update, not necessarily the instant a later caller reads it. It never reports `idle: true`: no movement, no messages, or an animation clear does not establish that the server has no activity queued.

A live one-tile navigation from (3219, 3269, level 0) to (3220, 3269, level 0) was sent and completed on observed arrival. A script polling the monitored facade observed `idle: false` with movement evidence during the journey. A read 100 ms after arrival was still `known`, illustrating why this is evidence of the last update rather than a live, continuously refreshed activity state. The character logged out cleanly. A temporary Linux subreaper supervised the service and the zombie count was zero afterward.

A separate debug-assisted tree interaction used the ordinary location action and waited for the observed target change. A 25 ms polling script recorded three separate animation instructions for 879, a clear, a logs message, a one-log backpack gain, and the completed target-change outcome. Its sampled sequence was `879, swing message, 879, 879, clear, logs message, log gain, completed`. Sampling reads animation before messages and inventory, so this sequence does **not** establish packet ordering when observations arrive between polls. In particular, it does not establish whether the clear preceded the server's log gain or whether the clear alone ended the action. The bot moved into interaction range, the tree changed, and the character logged out cleanly. No dev grant was sent in this probe. The temporary subreaper again left zero zombies.

These observations do not establish a general way to identify server-side idle or completed skilling activities. Repeated animation instructions also show why one animation instruction is not a durable activity state. The arrow-shaft workflow continues to use explicit tree changes and inventory deltas, not this view, to decide what to do next.
