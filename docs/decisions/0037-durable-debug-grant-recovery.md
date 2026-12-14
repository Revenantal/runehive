# 0037. Track debug grants in durable recovery

- **Status:** accepted
- **Date:** 2026-12-14
- **Supersedes:** [0027](0027-grants-do-not-hold-recovery-markers.md)
- **Extends:** [0025](0025-durable-interaction-evidence.md)

## Context

Decision 0027 excluded grants from the recovery marker because the command is sent through a separate staff session, not the ordinary character's connection. That does not eliminate uncertainty about a grant's effect on the character. The owner authorized durable recovery for debug grants; a potentially submitted grant must not silently permit later actions or a restart as if its outcome were known.

## Decision

- Record a debug-grant interaction intent durably before submitting a monitor or script grant, and gate further actions while it is unresolved. A grant requires the bot service's durable recovery journal; it is never automatically retried.
- A submitted command is not proof of a server effect. The host may settle it as observed only after an operator-verified item ID, a known baseline unchanged through submission, and one later backpack packet showing the requested increase with other items unchanged. Durable settlement must succeed before the gate is released. This inventory change is practical evidence, not causal proof: an unrelated or delayed update can look identical.
- Without the required observation and durable settlement, the grant remains pending, including on uncertain submission or cancellation. The recovery marker survives logout and restart; the operator must assess the uncertainty using the existing recovery and acknowledgment process. A settled grant permits normal marker archival after confirmed logout if other conditions are met.
- Preserve the debug-only authorization and unclean-evidence boundaries of [0016](0016-debug-item-grants.md). The separate staff connection's five-idle-minute policy remains governed by [0036](0036-idle-debug-grant-session.md).

## Consequences and verification

Unlike decision 0027, a debug grant can now hold the recovery marker even though it uses a separate login. Matching inventory evidence can release the barrier but cannot establish causation or guarantee safety; a wrong operator mapping can produce a misleading settlement. Server-free tests cover durable intent, observation, uncertainty and follow-on blocking; no live verification is claimed. See the [monitor CLI](../../packages/headless-monitor/docs/cli.md) and [`devGive` API](../../packages/headless-client/docs/api/dev-give.md) for operational details.
