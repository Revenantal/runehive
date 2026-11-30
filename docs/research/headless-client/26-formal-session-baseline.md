# 26 · Formal client session baseline

[Headless client experiments](README.md) · [First formal slice](../../milestones/headless-client.md#first-formal-slice-one-session-and-a-bounded-walk)

**Status: one ordinary-player session and observed position verified; the first slice is incomplete.** This is evidence about the in-progress TypeScript session, not a claim that public APIs, collision state or movement are implemented.

## Goal and success criteria

Using the existing shared vanilla server and an owner-authorized account, verify that the formal session can complete an ordinary-player login, decode a current character position from subsequent player updates, request logout and observe the transport close. No walk or other world interaction is requested. A login rejection, missing position, framing failure, elevated permission or missing logout closure is not success.

## Setup and observations

On 2026-11-29 the service status reported `remote (held by devserver)`; no additional server was started. Local web-client reference revision was `7d6ca61abda277cfed87d542e9e4aa3fe383b38d`; local engine reference revision was `5522cd0cd82f0df07d99c142574d4706815f1c9c`. These do not independently establish the remote deployment revision. The probe retrieved the server's 40-byte checksum response through the normal client endpoint and supplied credentials via a silent, process-local prompt; no `.env` or account value was written. Device and client seeds were supplied to the formal session through its host.

The TypeScript login/session code accepted one ordinary-player session. Its framed position observer reported a known tile `(3245, 3259, level 0)`. The probe sent keepalives while awaiting position, requested the logout interface button and observed subsequent transport closure. Its session status then reported `DISCONNECTED`, which is expected after closure. No game movement was attempted.

## Limits and reproduction

One success does not verify all packet types, reconnect, general collision reconciliation or long-lived operation. Logout closure after the request does not prove causal attribution or that any previous game action stopped. The probe uses an owner-supplied account and host, with a bounded login, observation and logout; `tools/headless-experiment/demos/formal-session-probe.mjs` exercises the in-progress formal session modules directly and is not a supported package API. Supply credentials through an environment or secure process-local prompt, never a command, retained fixture or log. The session's public API and formal client usage documentation remain future work.
