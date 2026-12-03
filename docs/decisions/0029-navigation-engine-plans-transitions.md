# 0029. The navigation engine plans through doors and level changes

- **Status:** accepted
- **Date:** 2026-12-03
- **Extends:** [0011](0011-latest-observed-walking.md), [0013](0013-bounded-location-interaction.md), [0026](0026-nearby-objects-and-ground-item-interaction.md)

## Context

The owner wants navigation to behave like point-and-click: an agent names a destination and the engine handles doors, ladders and stairs. A script should not know that a door is in the way. The live Greedy Looter run showed the cost of the alternative: door-opening logic inside a script, and a scene that is briefly invalid after each door.

## Decision

- Add `navigateTo(target, options)`. A target is a tile or an observed handle such as a ground item or location. The engine plans the route, opens closed doors and gates on the way as ordinary interactions, replans after each observed change, and continues. `interact` will use the same engine for its approach, so a script's pickup is "find the item, `interact` with `Take`".
- **Planning range is the observed area only.** The engine plans over what the character has perceived (and later the shared discovered map), never over unexplored archive data, in line with the discovery rule. A destination beyond that is unknown, not "unreachable".
- **Level changes are learned by use.** The engine may climb a ladder, stair or trapdoor, observe where the character arrives, and record that transition as an evidence-backed discovery that later plans can use. It never assumes a destination. The first slice covers same-level doors and gates only; an unsupported or unobserved level change must not be represented as a proven blockage.
- **Failure is structured.** The result is `completed` with a trace of legs and transitions, `blocked` naming the blocker (which door, its tile, and what the game said, such as "locked"), or `unknown` when something was sent but not confirmed. The engine does not try other doors or retry on its own after `blocked`; the script decides. An uncertain action is never replayed.
- Options let the agent steer: `avoid` tiles or areas, `allowTransitions`, and a cap on transitions.

## Scope clarification (2026-12-03)

The owner clarified that persistent memory and remembering or ranking preferred routes belong to the future agent layer, not this navigation-engine milestone. The engine may retain bounded, transient observations and transition outcomes during one journey to navigate safely. This decision does not require building a persistent discovered-map store or durable transition memory now. Any later shared knowledge must remain evidence-backed and must not reveal unexplored terrain.

The navigation engine handles ordinary local detours, observed doors and routine replanning toward a requested destination or waypoint. It does not undertake open-ended strategic exploration or repeatedly try alternatives after a confirmed blocker. When its bounded observed area does not support a safe route, it stops and reports the evidence and limitations; lack of coverage is `unknown`, not proof of a blockage. The agent can choose a broader alternative or intermediate waypoint. Exact local search bounds remain subject to testing.

## Consequences and verification

Scripts shrink and door handling lives in one tested place. A door is identified from the client's own location data (a wall-shaped location offering `Open`), not from game knowledge supplied to agents. Server-free tests cover the planner on synthetic scenes; live tests follow each slice.
