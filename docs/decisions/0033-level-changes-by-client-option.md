# 0033. Level changes use the client's own Climb options

- **Status:** accepted
- **Date:** 2026-12-04
- **Extends:** [0029](0029-navigation-engine-plans-transitions.md), [0031](0031-interrupted-walks-may-be-superseded.md)

## Context

Decision 0029 left level changes for later. A destination on another level cannot be reached by walking, and the journal used to stay unusable for the rest of a session after the character changed level, because the server sends every zone again without a rebuild.

## Decision

- A destination whose level differs from the character's is approached by a location in view that offers the matching client option: `Climb-up` for a higher level, `Climb-down` for a lower one. The engine reads only the option label, never assumes where a ladder, stair or trapdoor leads, and does not use options such as `Climb` that open a menu or `Open` on a trapdoor.
- It walks toward the nearest such location, doors included, then uses it through the ordinary interaction path. A level change is accepted as the outcome when the character is next seen on another level (`level-changed` evidence); a climb that is not seen to change the level stays `unknown`.
- Each climb changes one level at a time; the journey replans on the new level, so a destination several levels away needs several climbs.
- The scene journal treats a level change, or a jump of more than one zone, as a new epoch in the same build area: earlier events are dropped and the refresh evidence must be gathered again before any new walk.
- Nothing is remembered between journeys. If no suitable location is in view, the journey ends `unknown` (`no-level-change-in-view`) and the caller chooses where to look.

## Consequences

Journeys can climb and descend by ordinary options, with evidence of the result. The engine does not know what is on the other side until it arrives, and never tries a different staircase after a confirmed refusal. Tests use synthetic scenes; live behavior is recorded in research.
