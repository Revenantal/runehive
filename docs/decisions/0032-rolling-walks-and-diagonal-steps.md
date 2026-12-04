# 0032. Walks may cross zones, hand over early, and step diagonally

- **Status:** accepted
- **Date:** 2026-12-04
- **Extends:** [0012](0012-bounded-same-region-walking.md), [0030](0030-build-area-clipped-zone-refresh.md), [0031](0031-interrupted-walks-may-be-superseded.md)

## Context

The first navigation slices kept each walk request inside one 8×8 zone, plus a single step across, and routed only north, south, east and west. The result was slow and choppy: the character stopped at every zone boundary to wait for arrival and a fresh scene, and diagonal travel became a staircase that costs two ticks per diagonal tile.

## Decision

- **Cross-zone walks.** A walk request may span the whole route inside the observed scene. Each request is still planned from a fresh, refreshed scene, and a zone crossing mid-walk is treated as an interrupted walk (0031) that the next plan supersedes, so nothing is replayed. The one-zone restriction and its helper are removed.
- **Early hand-over.** A leg that merely heads for a far destination may end `unknown` (`handed-off-near-destination`) once the observed position is within three tiles of its target, and only when the target is more than six tiles from where it began. The next plan is sent at once, and the new request supersedes the old, so the character keeps moving. Exact destinations and legs that end at a door are never handed over early: they wait for observed arrival.
- **Diagonal steps.** Routes may use diagonal unit steps, but only when both neighbouring tiles are free and no wall edge lies on any of the four edges around the corner. That is stricter than the server's own rule, so a plan never relies on the server cutting a corner. Door crossings stay cardinal. Waypoints are placed at every change of direction, so each stretch between waypoints is a single straight or diagonal run and the server's stepping cannot differ from the plan.
- **Durable markers.** When an interrupted walk is superseded by a later request that was sent, the earlier marker is settled as `superseded` (`later-walk-request-sent`); only the latest interrupted walk stays pending for crash recovery.

## Consequences

Travel is smoother and diagonals take their real tick cost. Each journey leaves at most one interrupted walk pending. Tests cover the router, planner, controller, runner and store; live behavior of the new hand-over has to be observed, and other players' effects on the scene remain a source of interruptions.
