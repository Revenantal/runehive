# Bank entry survey: observed ladders, no bank yet

[Experiment index](README.md) · [Interaction interface design](../../system/headless-client/engines/interaction-interface.md)

**Date:** 2026-12-08. Ordinary-player character `adrian` on the existing remote world; its revision was not independently established. Dev/debug/grants were enabled but no grant was sent. The temporary fixed survey scripts were removed.

## Observations

- At (3222, 3270, level 0), the observed NPCs were sheep, goblins and ducks; the survey found no nearby location with a bank or climb option.
- A human-directed journey toward the previously observed ladder area ended `unknown/action-outcome-unknown` after a final sent walk was invalidated. The last live position was (3226, 3214, level 0). Its interrupted-walk marker was inspected; read-only recovery observed the same position. With standing owner authorization for interrupted-walk markers, it was acknowledged and archived as unknown, not treated as a proven arrival.
- From that observed position, the next journey opened an observed door, walked to the previously observed ladder, and climbed to (3228, 3213, level 1). Two visible ladders offered climb options. A further journey selected the observed `Climb-up` option and reached (3228, 3213, level 2). Both ladders there offered `Climb-down`; the survey found no visible bank option or NPC with bank/trade options. Both sessions logged out closed.

## Owner-directed follow-up

The owner suggested Draynor or Al Kharid and permitted a wiki map for human reference. A temporary human-authored driver supplied destinations; no wiki map or bank location was added to agent knowledge. The navigation engine still planned from observed local scenes. The Draynor-directed attempt descended and reached (3201, 3233, level 0), but returned `unknown/no-route-in-observed-scene`. Nearby intermediate attempts also returned unknown; a target at (3199, 3225) was classified `walkable` in the current model, not proven reachable. A later interrupted walk toward (3201, 3215) was reviewed and archived as unknown after recovery observed that destination. Another walk toward (3204, 3201) was likewise reviewed and archived as unknown; recovery did not establish its outcome. These acknowledgments were limited to interrupted walks under the standing owner authorization.

An Al Kharid-directed attempt began at the subsequently observed (3202, 3204), and reached (3253, 3212) before another `unknown/no-route-in-observed-scene`. Bounded alternative waypoints observed arrivals including (3235, 3227), (3236, 3232), and finally (3255, 3210), but did not reach a gate. A subsequent northward waypoint attempt observed (3236, 3232) and (3233, 3238), then returned `unknown/no-progress-detected`; the character logged out closed and is offline. No coins were granted and no gate or bank request was sent.

## Limits

These observations do not prove an area contains no bank, any route is physically blocked, or a particular NPC or object will open a bank. No bank interface, deposit or withdrawal was observed. A human-directed wiki-derived destination is not a discovered map or gameplay fact for an agent. Finding an entry point remains open; the local planner does not choose a strategic route around distant obstacles.
