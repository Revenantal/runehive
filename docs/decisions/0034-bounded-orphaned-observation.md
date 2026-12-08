# 0034. Bound orphaned observation without cancelling the game action

- **Status:** accepted
- **Date:** 2026-12-08

## Context

A sealed script can request an interaction that waits for a location change, such as a tree changing after chopping. While the script remains alive, the ordinary per-action deadline must not stop observing healthy chopping. Previously, when the whole-script deadline killed the sandbox, the host kept that observation alive indefinitely. Untrusted scripts must not be able to retain unlimited host-side work, but neither a deadline nor cancellation proves that an already-sent game action stopped.

## Decision

- The ordinary per-action deadline still does not apply to a requested `location-changed` wait. No timer is interpreted as game idleness or a completed chop.
- When the whole sealed-script deadline expires, kill the sandbox and abort the host's observation signal. This sends no game cancellation; the character's in-game action may continue. The host waits for the in-flight request to settle, including durable recovery bookkeeping, before releasing the runner. A non-cooperative host action can still leave it occupied; safety takes priority over claiming a hard bound.
- If a request may have been sent and no qualifying completion evidence was observed, report `unknown` and retain the durable interaction intent. Block later actions and new active scripts until recovery is resolved by the existing explicit operator process. Do not replay or claim the action stopped. A known observation remains distinct from a gameplay interpretation.
- Owner cancellation remains explicit and can end observation earlier; it likewise does not establish the game outcome. Failure before dispatch can be classified as unsent rather than uncertain.

## Consequences

This replaces the earlier experimental policy of keeping the observation alive indefinitely after the sandbox deadline. Long-running gameplay is not stopped by the timer, but automated progress may require operator review if the sandbox deadline expires before evidence arrives. The wall and runner tests use synthetic actions and durable markers; production behavior still depends on the host's action implementation honoring cancellation and the durable recovery service. Generated scripts remain disabled pending the remaining admission and security review.
