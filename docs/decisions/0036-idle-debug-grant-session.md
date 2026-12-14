# 0036. Retain the debug grant session briefly between requests

- **Status:** accepted
- **Date:** 2026-12-14
- **Amends:** [0016](0016-debug-item-grants.md) (per-request logout only)

## Context

The owner explicitly requested retaining the separate staff session for five idle minutes instead of logging out after every grant. Reusing it avoids repeated elevated logins during a debugging session, at the cost of keeping a privileged connection open longer.

## Decision

The host may retain one serialized staff connection for five minutes after a grant, with keepalives while connected. It closes the local transport on idle expiry, service shutdown, connection failure, or failed or cancelled grant transport work; it must not retry an uncertain grant. Closing a transport does not prove server logout. The next request logs in again if necessary.

Durable grant recovery is governed separately by [0037](0037-durable-debug-grant-recovery.md). All other boundaries in decision 0016 remain: the explicit dev flag is required; the staff account and host-owned credentials are never available to agents or scripts; the target remains an ordinary player; each grant is recorded as debug activity and is not clean evidence. Access to a grant-enabled unauthenticated monitor permits viewers to request grants, so it must remain on a trusted interface. The server still enforces command authorization; login rights alone do not prove it.

## Consequences

The staff character remains visible and privileged for up to the idle interval, or until an earlier close. An unexpected process or network failure can leave server-side session state until the server detects disconnect. This is a bounded local-connection policy, not proof of immediate server logout or grant success.
