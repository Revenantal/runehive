# 0028. Viewer input does not hold a recovery marker

- **Status:** accepted
- **Date:** 2026-12-03
- **Extends:** [0022](0022-durable-recovery-barriers.md), [0027](0027-grants-do-not-hold-recovery-markers.md)

## Context

Decision 0022 kept a recovery marker after any human viewer input, because the host cannot attribute or confirm what a person's action did. In practice the owner moves and drops items with the viewer, the characters then stand idle, and a confirmed clean logout still left both accounts `recovery-required`, blocking every restart. A person in control sees the result of their own input, and a fresh login observes position from scratch.

## Decision

- Viewer input no longer marks the run as having acted. After a confirmed `closed` logout, the marker is archived if every tracked script action settled and no untracked script action was attempted.
- A marker still stays for an unresolved tracked script action, an untracked script gameplay action, or an unconfirmed logout. Human-interruption attribution of script actions is unchanged: a person's input still makes a pending script action's outcome unknown.

## Consequences and verification

Viewer use no longer blocks restarts. The marker no longer records that a person acted. A server-free test covers viewer input that reports no action. Earlier markers created under the old rule are cleared only by operator acknowledgment.
