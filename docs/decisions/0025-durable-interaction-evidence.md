# 0025. Persist interaction intent by category and settle only on recognized evidence

- **Status:** accepted
- **Date:** 2026-12-03
- **Supersedes:** [0024](0024-durable-chat-evidence.md)

## Context

Decision 0024 tracks walks and chat but leaves NPC, dialogue, inventory, location and interface actions as an untracked conservative barrier. Those actions carry targets and game text that do not belong in recovery files, and an observed change does not prove that game activity stopped.

## Decision

- Preserve decision 0024's marker, walk and chat evidence, bounded read-only reconnect, and operator acknowledgment.
- Before dispatching a script-initiated NPC, dialogue, inventory, location or interface action, synchronize a unique action ID and one fixed category. No target, option, item, text or coordinates are stored or forwarded.
- Settle a result only on recognized evidence: **`not-sent`** when the client proves no request was sent, or **`observed`** when the client observed the expected outcome after a sent request. `observed` is a local observation, not proof that the character is idle or that further action is safe. A sent request with an unknown outcome, a missing acknowledgement or an unrecognized result stays pending and blocks later automatic script and event-script actions. Nothing is retried.
- Marker schema remains version 3; the new `interact` kind is additive. A build that predates this decision rejects such markers, which fails closed.
- Explicit viewer input stays outside this script gate and retains the barrier.

## Consequences and verification

Completed interactions no longer leave a permanent barrier, while ambiguous ones do. Server-free tests cover ordering, privacy, ambiguity, category validation and follow-on blocking. No live verification is claimed.
