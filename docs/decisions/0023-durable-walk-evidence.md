# 0023. Persist walking evidence and recover read-only after disconnect

- **Status:** superseded by [0024](0024-durable-chat-evidence.md)
- **Date:** 2026-12-03
- **Supersedes:** [0022](0022-durable-recovery-barriers.md)

## Context

Decision 0022 retained an account marker after every attempted action. That preserved uncertainty but required human review even after a walk whose arrival was observed and whose request had settled. Reconnecting must not turn a later position into proof that an old request was sent or that another action is safe.

## Decision

- Keep the pre-worker, owner-only durable marker and the explicit operator acknowledgment path. Existing schema-version-one markers remain valid and unresolved; no action information is invented for them.
- For script-initiated `walkTo`, record a validated action ID and destination in a version-two marker, synchronize it, and wait for the manager's acknowledgment **before** invoking the game action. Record recognized arrival or known-unsent results separately and synchronize them before returning to the script. An interrupted send, missing acknowledgment, exception, or unrecognized outcome remains pending. A pending walk prevents another tracked walk, and an unknown possibly sent walk blocks subsequent automatic script and event-script actions in that session.
- A closed logout can archive a version-two marker automatically only if no pending walk and no untracked gameplay action remain. Viewer input, chat, dev grants and all other actions still retain the conservative barrier. Completed archives retain at most the most recent 64 settled walks and a dropped count; this is not a complete audit log.
- After an unexpected loss of a connected worker, the running service can make up to three bounded read-only recovery attempts using the start credential held temporarily in service memory. Retry delays are 11 seconds initially and 15 seconds between failed attempts. Recovery needs the monitor, has no scripts or gameplay controls, and never replays an old action. Operator stop, explicit acknowledgment and shutdown cancel pending attempts. Scheduled attempts do not survive service restart; the marker does.
- A fresh recovery session may record that its observed position matches a pending walk's destination, linked to that recovery generation. This observation is not an outcome: the request might never have been sent, and a matching position neither proves timing nor establishes safe follow-on. The marker remains pending for human review. `bot evidence` exposes the credential-free marker locally.

## Consequences and verification

This is deliberately a walking-only slice. Interaction outcomes and human input have different semantics and continue to require review. No gameplay worker or script is automatically resumed. A recovery worker is bounded even if it stalls; no new LostCity server is started. Deterministic tests cover intent-before-dispatch, crash and timeout windows, stored outcome validation, version-one compatibility, retries, cancellation and generation isolation. A [live walk followed by an idle worker failure](../research/headless-client/49-durable-walk-recovery.md) observed persisted arrival and a subsequent read-only recovery; it did not interrupt a walk in flight or prove safe post-disconnect reconciliation.
