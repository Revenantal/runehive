# 0027. A debug item grant does not hold a recovery marker

- **Status:** superseded by [0037](0037-durable-debug-grant-recovery.md)
- **Date:** 2026-12-03
- **Extends:** [0016](0016-debug-item-grants.md), [0022](0022-durable-recovery-barriers.md)

## Context

Decision 0022 keeps a recovery marker after any untracked gameplay action. The host counted a debug item grant as one, so a clean session that only received a grant still left its account `recovery-required` and blocked the next start, twice in the owner's live testing. A grant is sent by the separate staff login under decision 0016. It writes nothing through the character's own connection and leaves no action of that character in flight.

## Decision

- A debug item grant, from the monitor or a script, no longer marks the run as having acted. A confirmed logout can then archive the marker when everything else settled.
- The run is still marked as not clean evidence, and each grant still emits its attempted and outcome events. An uncertain grant outcome still blocks a script's later automatic actions in that session.
- Viewer input still holds the marker, because it acts through the character's own session.

## Consequences and verification

Receiving items no longer blocks restarts. A grant's effect on the character's inventory remains unproven unless observed. A server-free test covers a grant that does not report an action.
