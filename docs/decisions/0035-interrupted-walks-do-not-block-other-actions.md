# 0035. An interrupted walk does not block other actions

- **Status:** accepted
- **Date:** 2026-12-11
- **Extends:** [0031](0031-interrupted-walks-may-be-superseded.md), [0023](0023-durable-walk-evidence.md)

## Context

Decision 0031 let a fresh _walk_ follow a walk that lost scene evidence. Any other action was still refused, both by the durable marker and by the host's movement gate. In practice a navigation script often ended on an interrupted walk and the next script's first action, such as a tree request, was refused until a person acknowledged the marker and restarted. Scripts are expected to be restartable loops that re-read the world before acting, so this refusal protected nothing: an interrupted walk has no effect beyond where the character stands, which every later action observes.

## Decision

- A walk whose request was sent and whose scene evidence was later lost no longer blocks chat or an interaction, in the marker or in the host gate. The host gate reuses the movement controller's existing distinction (`blocksLogout`): a walk in flight, a pending write, or an unknown outcome after a timeout or a failed write still blocks.
- An interaction whose own request is observed to complete supersedes earlier interrupted walks, recorded as `later-interaction-observed`. An interaction that was not sent, or whose outcome stays unknown, leaves them pending. Chat does not supersede a walk.
- A clean closed logout archives a marker whose only pending actions are interrupted walks, keeping them as recorded with no invented outcome. Any other pending action, such as a sent interaction with no observed result, still keeps the marker for review.
- When a run becomes gated, the host emits one `interruption` event (monitor event type `script`) with a flat summary: what was attempted and why it is unconfirmed, the character's position, a backpack summary, recent game messages (untrusted text), any open dialogue, and that the gate is closed. It never states the action's outcome. This is the report an agent receives in place of a human prompt.

## Consequences

Restarting a script after an interrupted navigation no longer needs a human. Replaying an uncertain sent action is still never automatic: a sent but unconfirmed interaction, chat or inventory action keeps blocking. A restarted loop must re-observe before acting; the example scripts and agent documentation should say so.
