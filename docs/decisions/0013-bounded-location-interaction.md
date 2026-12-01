# 0013. Location interaction is opt-in, observed and one at a time

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The ordinary client shows nearby objects with a name and numbered options, and the server refuses a location request from a distance unless the client first sends its route with an operation-click walk ([research 20](../research/headless-client/20-world-object-tree.md)). Decision [0012](0012-bounded-same-region-walking.md) bounded walking; interaction reuses its scene evidence.

## Decision

A host may additionally grant `interaction` (it requires `walking`). The script then sees `player.nearbyLocations()` and `player.interact(location, option, signal)`.

- Nearby locations come only from zones the session has actually refreshed, replayed over the integrity-checked region assets, inside the same local perception square, and only when the refresh-pattern verifier accepts the scene. Names and options are the text the ordinary client displays; locations without options are omitted. Nothing else about the world is exposed.
- `interact` accepts only a location returned by the current observation (same id and tile) and an option it offers. It plans a route to a tile beside the footprint, sends the operation-click walk and the option as one write, and then observes.
- The outcome reports evidence separately: server messages, experience changes, backpack changes and a change to the target location, each only when the earlier state was observed. `completed` requires the target location to change, or both a backpack gain and an experience gain after the request. A message such as a refusal is evidence, not an interpretation. A deadline, lost evidence or lost session is `unknown`, and an unknown or active interaction blocks further walking and interaction in that session.

## Consequences

The first interaction sample can be written and reviewed without any hidden world knowledge. The completion rule is a deliberately narrow, tree-shaped criterion and other activities need their own rules. Nothing is known about the effect of an interaction that is still running after a deadline, so the session is not reused for further actions. Every live use needs owner approval for that session.
