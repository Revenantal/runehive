# 0022. Preserve uncertain runs before reconnecting

- **Status:** superseded by [0023](0023-durable-walk-evidence.md)
- **Date:** 2026-12-03

## Context

A worker can disconnect after the server receives an action but before the client observes its result. A fresh worker has new protocol and state trackers and cannot inherit the old action gate. Confirmed logout, process exit and service restart do not establish the outcome of an earlier action.

## Decision

- Before launching a bot worker, reserve a credential-free, owner-only marker under the checkout's Git-ignored `.runehive/recovery/` directory and synchronize it. An existing marker refuses ordinary starts, including after a service restart or failure before the manager receives a connection notification. Storage errors fail closed.
- Conservatively retain the marker after **any** action attempt, even if logout closes and the action appears to complete. Only a session with a confirmed closed logout and no action attempts automatically releases it. This deliberately requires human review after ordinary gameplay until action-specific durable evidence and reconciliation exist.
- `bot recover` is an operator-initiated, bounded read-only login with fresh session trackers; it allows up to three attempts, no scripts, viewer actions or dev grants, and does not clear the marker. A supervisor deadline bounds a stuck recovery worker. No uncertain action is automatically replayed.
- After assessing the fresh observations and any other available evidence, a human may explicitly acknowledge uncertainty. The marker is archived as a decision record; this permits a new start but does not assert that the previous action completed, failed or stopped. The old outcome remains unknown. The marker records an account and run, not the old action criterion or a reconstruction of missing observations.

## Verification and consequences

Server-free tests cover markers across manager replacement, failure before connection, action attempts, clean action-free logout, corrupt storage, observation-only control and bounded recovery-worker termination. [Live observation 48](../research/headless-client/48-read-only-recovery.md) records one fresh read-only login and leaves the original marker unresolved.

The policy trades availability for safety: a normal completed action also requires review. Old sessions from before the feature cannot be retrospectively marked without retained evidence. The service does not automatically reconnect gameplay sessions or compare action-specific criteria; neither fresh state nor acknowledgment proves an interrupted action's outcome.
