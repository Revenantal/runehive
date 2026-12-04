# 0031. A walk that loses scene evidence may be superseded by a fresh walk

- **Status:** accepted
- **Date:** 2026-12-04
- **Extends:** [0012](0012-bounded-same-region-walking.md), [0022](0022-durable-recovery-barriers.md), [0023](0023-durable-walk-evidence.md)

## Context

A journey of many steps will often see its scene change mid-walk: a door changes, a zone refreshes, the server rebuilds the build area. The walk gate already reports such a walk as `unknown` / `observation-invalidated` and lets a fresh, freshly checked walk follow it. The host nevertheless blocked every later action after any unknown sent walk, so a journey ended at the first interruption, and the durable marker could not hold a second walk.

## Decision

- The journey engine treats a sent walk that ended `unknown` with `observation-invalidated` as **interrupted**, waits briefly for a fresh scene, and replans from the next observed position, at most eight times per journey. A confirmed refusal, a human interruption, a timeout, a failed write or an unsent request are not interrupted: they still end the journey.
- The durable marker keeps the interrupted walk pending, flagged `interrupted`, so a crash still requires recovery. Only walks that are all interrupted may precede another walk, up to four pending. Any other pending action still blocks new actions.
- A later walk that ends in observed arrival settles the earlier interrupted walks as `superseded` (`later-walk-arrival-observed`). A later request that was never sent leaves them pending. This claims only that the later request governed the character's movement; it does not claim the earlier walk completed.

## Consequences

Long journeys survive ordinary scene changes without replaying anything: each new walk is planned from a fresh observed position and scene. A session that ends while a walk is interrupted still requires recovery. Tests cover the runner, the adapter and the store; live behavior of an interruption has not yet been observed.
