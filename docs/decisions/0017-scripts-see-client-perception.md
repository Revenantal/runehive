# 0017. Scripts see what the client perceives, not what it stores

- **Status:** accepted
- **Date:** 2026-12-01

## Context

The owner wants a script to have what a typical ordinary client has, not only the helpers we happen to write: environment details a helper does not cover should still be readable. An ordinary client also holds things the project deliberately withholds from agents until they are discovered: the whole-world map and the definitions of every item and object (the [discovery-first rule](../system/discovered-map.md) and AGENTS.md). Two readings were put to the owner on 2026-12-01: the client's **perception** (what its screen and state would show for this character), or the **whole client** including its complete cache.

Today a script is handed four methods but runs in the bot's process, so it can also reach the environment, the checkout, the network and the cache (see the [boundary probe](../research/headless-client/45-script-execution-boundary.md)).

## Decision

- A script receives a **read-only view of what the client perceives**: own position, nearby players, NPCs, ground items and map objects, inventory and equipment, skills, messages, open interfaces and dialogue, and similar state an ordinary screen would show. Helpers are conveniences over this view, not the only way to read it.
- Every field carries its own freshness (`known`, `stale` or `unknown`) and its observation time. Unobserved data is never turned into `false`, `0` or `null`.
- Names, options and other definition data appear only for things the character has observed. The static cache (the whole map, the full definition tables) stays on the host and is never handed to a script. Action results and refusals must not reveal unobserved terrain or definitions.
- The view crosses to the script as **plain copied data**, and actions cross as typed requests the host validates. No live host objects are shared.
- The same view serves a human watching through the monitor and, later, the agent; neither gets server logs, the database or other characters' sessions.

## Consequences

- Stages 3 and 4 of the client plan now include building this view, starting with what is already decoded and extending to NPCs, ground items, inventory, skills, messages and interfaces. Each addition needs an observation source, freshness rules and tests.
- Because the view is plain data, the isolation wall can be chosen separately from what crosses it. The [script execution boundary](../system/headless-client/engines/script-surface.md#execution-boundary) remains unbuilt, and no generated script may run until it exists.
- Host-side name resolution is required: a script receives resolved labels for observed things, not ids it could use to look up a table.
- This does not authorize model calls, generated-code execution, or any new game action.
