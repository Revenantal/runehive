# Ladder navigation: one ascent and descent

[Experiment index](README.md) · [Navigation engine](../../system/headless-client/engines/navigation.md)

**Date:** 2026-12-04. Ordinary-player character `adrian`; dev/debug/grants were enabled but no grant was sent. The remote world revision was not independently established. The temporary fixed probe was removed after use.

## Observations

- From (3206, 3208, level 0), a bounded waypoint journey toward (3223, 3214, level 0) reported observed arrival after several interrupted walks, later walks, and observed door changes.
- A subsequent request for (3229, 3213, level 1) approached the observed Ladder at (3229, 3213), sent option 1, and recorded `level-changed` from 0 to 1 and a completed interaction. The character was observed at (3228, 3213, level 1). The overall journey ended `unknown/no-route-in-observed-scene` rather than arrival at the requested tile. Logout was reported closed.
- In a fresh session at (3228, 3213, level 1), a request for (3228, 3213, level 0) used option 3 on the observed Ladder. A `level-changed` observation from 1 to 0 preceded the completed interaction and the journey reported `completed/arrival-observed` at (3228, 3213, level 0). Logout was reported closed.

## Follow-up: walking after level changes

A later bounded session started at (3228, 3213, level 0). It used the observed Ladder at (3229, 3213), recorded `level-changed` from 0 to 1, and reported observed arrival at (3228, 3213, level 1). It then sent a walk to (3228, 3214, level 1), with observed arrival. A subsequent descent recorded `level-changed` from 1 to 0, followed by a sent walk and observed arrival at (3228, 3214, level 0). All three journeys reported `completed/arrival-observed`; logout was reported closed. Dev/debug/grants were enabled, but no grant was sent. After adding bounded fallback among observed climb candidates, a second run repeated the same ascent, level-1 walk, descent and level-0 walk with observed arrivals and a closed logout. It did not exercise fallback to a second candidate; that case has synthetic coverage.

## Limits

These observations cover one Ladder, not general proof for stairs, trapdoors or other locations. The first destination was not reached. The observation does not independently establish that a build-area rebuild occurred or why the post-ascent plan had no route. Interrupted walk outcomes remain distinct from later observed arrivals.
