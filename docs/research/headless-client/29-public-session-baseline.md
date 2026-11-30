# Public host session baseline

[Experiment index](README.md) · [Prior internal-session baseline](26-formal-session-baseline.md)

## Goal and success criterion

On the existing shared vanilla server and an owner-approved disposable ordinary account, exercise only the package's public `createHostTransport` and `openHostSession` API. Success requires an accepted ordinary-player session, a known position through the read-only `session.player` view, a logout request and subsequent observed transport closure. Use bounded signals, keepalives while waiting, and no game movement or interaction. Reject, timeout, stale or missing position and unobserved closure are not success. Closure following the request does not prove causality or that any previous action stopped.

The host retrieves normal-client checksums and supplies credentials, a distinct device ID and random seed; scripts receive only the player view. Credentials must not be printed or written to files. The retained probe makes one attempt and does not start or configure a server.

## Result

On 2026-11-30, service status was `remote (held by devserver)`. The public API accepted an ordinary-player session, observed `(3245, 3259, level 0)` through `session.player.position()`, requested logout and observed the transport close. The probe issued no walk or other interaction. This meets the narrow criterion; it does not validate collision or movement. The remote deployment revision was not independently established.

Reproduction: check service status, then use `tools/headless-experiment/demos/formal-public-session-probe.mjs` with the host and approved account supplied through process-local environment variables. Keep account values out of shell history, files and logs.
