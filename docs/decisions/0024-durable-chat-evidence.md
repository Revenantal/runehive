# 0024. Persist chat write evidence without retaining message text

- **Status:** accepted
- **Date:** 2026-12-03
- **Supersedes:** [0023](0023-durable-walk-evidence.md)
- **Superseded by:** [0025](0025-durable-interaction-evidence.md)

## Context

Decision 0023 tracks walks but retains a recovery barrier after every public-chat action. Public chat has a narrower lifecycle: the ordinary-client transport can establish that its write completed, but cannot establish that anyone received, saw or acted on the message. Public text is untrusted and does not belong in the recovery journal.

## Decision

- Preserve decision 0023's pre-worker marker, walking evidence, bounded read-only reconnect, operator acknowledgment, and distinction between destination observation and action outcome.
- For script-initiated `say`, synchronize a unique action ID and the kind `say` before attempting the write; do not persist or forward the chat text to the recovery channel. A recognized completed write is recorded as **`sent`**, never `delivered`, `observed`, or `completed`. A recognized refusal before writing is recorded as `not-sent`. Synchronize the result before returning it to the script.
- An ambiguous write, missing acknowledgement, exception or unrecognized result leaves the action pending and blocks subsequent automatic script and event-script actions. No chat message is automatically retried. An explicit human viewer action remains outside this script gate and conservatively retains the recovery barrier.
- After confirmed logout, a marker containing only settled tracked walks and chat writes can be archived. Other action types and viewer input remain untracked for safe completion and retain the barrier. The bounded archive retains at most 64 recent results and a dropped count, not a complete audit trail.
- New markers use schema version 3. Version-one and version-two markers remain readable without adding inferred action details or automatically releasing their barriers.

## Consequences and verification

A recorded `sent` result is a local transport fact, not a claim about the server, another player, or the effects of text. This design avoids putting chat text in recovery files but does not change other observation or monitor retention. Server-free tests cover pre-dispatch ordering, privacy, ambiguous writes, follow-on blocking, clean logout, and old marker compatibility. No live chat verification is claimed for this slice. Other interaction types need separately reviewed evidence and safe-follow-on criteria.
