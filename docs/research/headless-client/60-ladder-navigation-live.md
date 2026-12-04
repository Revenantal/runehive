# Ladder navigation: one ascent and descent

[Experiment index](README.md) · [Navigation engine](../../system/headless-client/engines/navigation.md)

**Date:** 2026-12-04. Ordinary-player character `adrian`; dev/debug/grants were enabled but no grant was sent. The remote world revision was not independently established. The temporary fixed probe was removed after use.

## Observations

- From (3206, 3208, level 0), a bounded waypoint journey toward (3223, 3214, level 0) reported observed arrival after several interrupted walks, later walks, and observed door changes.
- A subsequent request for (3229, 3213, level 1) approached the observed Ladder at (3229, 3213), sent option 1, and recorded `level-changed` from 0 to 1 and a completed interaction. The character was observed at (3228, 3213, level 1). The overall journey ended `unknown/no-route-in-observed-scene` rather than arrival at the requested tile. Logout was reported closed.
- In a fresh session at (3228, 3213, level 1), a request for (3228, 3213, level 0) used option 3 on the observed Ladder. A `level-changed` observation from 1 to 0 preceded the completed interaction and the journey reported `completed/arrival-observed` at (3228, 3213, level 0). Logout was reported closed.

## Limits

These are one ascent and one descent through one observed Ladder, not general proof for stairs, trapdoors, other locations, or subsequent walking after a level change. The first destination was not reached. The observation does not independently establish that a build-area rebuild occurred or why the post-ascent plan had no route. Interrupted walk outcomes remain distinct from later observed arrivals.
