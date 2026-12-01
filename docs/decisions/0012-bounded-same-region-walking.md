# 0012. Public walking is bounded, same-region and last-observed

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

[Decision 0011](0011-latest-observed-walking.md) chose a last-observed walking contract because an external client cannot prove that no unseen server change exists ([research 34](../research/headless-client/34-scene-synchronization.md)). The remaining question was what the first public walk may rely on. Two live walks on an established character ([research 38](../research/headless-client/38-three-tile-walk.md)) arrived at their exact destinations through the internal controller.

## Decision

Expose walking as an opt-in host capability. When the host grants it, `session.player.walkTo(destination, signal)` plans only inside one loaded 64×64 region, through tiles within a fixed local-perception square around the latest observed position, and only while all of these hold:

- the observed position is known and unchanged between planning and sending;
- the journal shows the full refresh pattern (49 zones around the player, then a player-update boundary after the last change), no incomplete frame, and no later invalidating packet;
- static assets for the region and its eight neighbours passed the advertised integrity checks.

Static asset collision is a conservative planning aid. Server-side collision remains authoritative, and a walk request is not proof of arrival. Success is only an observed position equal to the destination. A deadline, invalidation or disconnect is `unknown`, and `unknown` blocks further movement until resolved. Every outcome says whether a request may have been sent (`requestSent`); only listed refusals count as unsent, so an unrecognized reason is treated as sent.

The perception square is a bounded local-view assumption, not discovered-map memory. A refusal such as `no-route-in-scene` reveals only that the conservative scene could not admit a route, and scripts must not treat it as evidence about the game world.

## Consequences

Walking works for short same-region trips without server changes. It does not promise a hazard-free world, cross-region travel, correct handling of in-flight changes, or protection from a script that infers map details by probing destinations. Perception tied to the discovered map, cross-region travel and running-build validation remain follow-up work. Any live use still needs per-session owner approval.
