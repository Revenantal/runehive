# `player.navigateTo(destination, signal)`

[API index](README.md)

An experimental **trusted active-script host helper**, available only with walking and interaction enabled and sealed samples disabled. It is not available to generated scripts or event scripts. It currently plans only within the latest fresh, observed local scene, not between regions or towns. A destination outside supported coverage returns `unknown`; it does not establish that the destination is blocked.

The helper plans and executes one walk or observed door interaction at a time, using the same action arbitration and durable evidence as the host's ordinary actions. It replans after confirmed actions. A server refusal is `blocked`; an unconfirmed action or unavailable scene is `unknown` and is never automatically replayed. The result is `{ status, reason }`, where status is `completed`, `blocked`, `cancelled` or `unknown`. Completion requires an observed position at the destination. A required `AbortSignal` requests cancellation; it does not establish that an in-flight action stopped. On script exit, the host cancels and waits for any outstanding journey.

`player.navigationProgress(after = 0)` returns `{ status: 'unavailable' }` before a journey, otherwise `{ status: 'available', events, missed, result }`. Events are ordered by `seq`; pass the last seen sequence to read later events. The recent event buffer is bounded and `missed` indicates discarded updates. The final result is retained separately until another journey starts. Current producers report start, observed positions and observed transitions; obstacle search, exploration and long-distance updates are not implemented. Each event reports observations, not guaranteed future conditions.

`player.cancelNavigation()` requests cancellation and returns whether a journey was active. While it is active, other active-script action methods refuse; event handlers continue to use their normal arbitration. The host does not start another script until the previous script's journey cleanup settles.
