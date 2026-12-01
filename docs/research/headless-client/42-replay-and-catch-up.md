# Replay growth and viewer catch-up

[Experiment index](README.md) · [Monitor revision plan](../../plans/headless-monitor-revision.md)

## Scope

On 2026-12-01, read one replay from the existing shared-server bot session without sending game input or starting another server. The bot had been running for approximately 620 seconds. The session was mostly idle and included a debug item grant; this is not a representative activity benchmark. Counted re-encoded server packet frames and their bytes, not SSE/base64 overhead or JavaScript object memory.

## Observed

The replay contained 2,476 packets and 22,605 encoded bytes. `NPC_INFO` accounted for 1,032 packets and 15,362 bytes; `PLAYER_INFO` accounted for 1,032 packets and 5,315 bytes. Together they were about 83% of packets and 91% of encoded bytes. The result includes login and startup state, so dividing by elapsed time is only a rough estimate, not a steady-state measurement.

The mirror retains a complete re-encoded history from login with limits of 8 MiB and 65,536 packets. Exceeding either drops the whole replay and makes it unavailable. At this one sample's average rate, 65,536 packets would be reached in roughly 4.6 hours, before the byte cap; real sessions and startup traffic vary. Each viewer receives the history independently. It can take time to consume because the pinned client processes a bounded number of packets per cycle.

## Catch-up boundary

The server emits an ordered `live` marker after delivering the initial replay. That means delivery to the browser, not processing by the graphical client. Existing control gating waits for that marker, an in-game client and five consecutive 100 ms polls of an empty client input buffer. This is a useful **heuristic**, not proof that client animations, map loading or every visual effect have settled. A continuous incoming stream or a failed viewer can prevent readiness.

The initial viewer now hides its canvas behind a synchronization message until that same control-readiness heuristic is met. Once the replay-end marker and client login arrive, it estimates progress from replay bytes delivered and the client's unread byte count, holding below 100% until readiness. Live packets can also occupy the input buffer, so the loading bar is an approximate, monotonic indication, not an exact packet-processing or rendering measure. A headless browser against a short live replay showed the message with a hidden canvas first, then revealed the connected canvas. This did not exercise an hour-long replay. On replay or client failure the canvas stays hidden and an error is shown. This masks the visible fast-forward but does not speed up replay, prove full visual equivalence, solve the cap, or persist history. A first in-memory timeline now uses packet timestamps and replays a prefix in a fresh viewer for each seek. In a short live browser check the historical viewer loaded and did not open a control socket; returning to live opened a new control socket. This does not establish correctness for long histories or all client state. Further work should measure long and busy sessions, compare late and full-history clients, surface replay usage and failure explicitly, and decide retention and snapshot strategy. Replay contains sensitive session data; any disk persistence needs a retention decision.
