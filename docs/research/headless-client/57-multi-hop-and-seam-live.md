# Multi-hop local journeys and a region seam, live

[Experiment index](README.md) · [Zone-transition continuity](55-zone-transition-continuity.md) · [Local door journey](56-local-door-journey-live.md)

On 2026-12-04 the ordinary-player `adrian` account used the existing remote world through the bot service (dev/debug/grants configuration; no grant sent, so this is not clean evidence). Each run used a temporary trusted sample that called `navigateTo` for a few legs I had checked beforehand with the offline `scene:dump --plan` diagnostic, which assumes a fully refreshed scene and is not live evidence. The samples were removed afterward.

## Observations

- **Doors from both sides.** From `(3227,3223)` one leg opened a door at `(3226,3223)` and a second door at `(3226,3214)` on the way to `(3227,3214)`. Another run opened a Large door at `(3243,3216)` and a Door at `(3230,3235)` while moving north, with each leg `completed` / `arrival-observed`.
- **Correct refusals.** Targets that were walled off, such as `(3254,3214)` and `(3246,3226)` from inside the building at `(3245,3214)`, returned `unknown` / `no-route-in-observed-scene` without sending anything. The offline diagnostic reproduced these as genuine wall layouts, not engine faults, so choosing another waypoint is a decision for the caller.
- **Back-and-forth.** One leg stepped `(3236,3216)` → `(3236,3214)` and back before continuing. It still arrived. A journey now stops with `no-progress-detected` if the same position yields the same step three times.
- **Build-area rebuild.** A hop ended `unknown` / `observation-invalidated` at `(3224,3248)`, the row where the server rebuilds the build area. The `REBUILD_NORMAL` packet retired the scene before the player update that showed arrival. The client now retires the scene after that update, so arrival on a rebuild tick is recognised. This is covered by synthetic tests only; no later live walk crossed a rebuild.
- **Region seam.** Starting at `(3224,3248)`, the walk to `(3224,3258)` completed. A second walk toward `(3224,3268)` crossed the z=3264 region boundary, the walking assets refreshed, and the walk ended `unknown` / `observation-invalidated` at `(3223,3266)`. The cause of that scene invalidation was not determined. The journey runner now treats such a sent walk as interrupted and replans, within a bound of eight, relying on the walk gate to refuse an unsafe follow-on. A later run from `(3224,3266)` to `(3224,3268)` completed. The interruption handling itself has not been exercised live.

Each unknown walk left a durable recovery marker. I inspected the evidence, ran read-only recovery, and acknowledged those markers because they came from my own bounded test walks and the observed positions agreed with the targets. Observed agreement does not prove the walks completed.

## Limits

This is a handful of short legs in one area. It does not show a long journey, a locked door, a level change, interruption by another player, or town-to-town travel.

## Far destination in one call

A single `navigateTo` to `(3224,3340)` from `(3224,3268)` approached it in observed steps: north into the next zone, west to `(3213,3271)`, then north to `(3213,3280)`, each leg `completed`. The next walk, to `(3213,3286)`, ended `unknown` / `observation-invalidated`, and the journey then stopped because the host refused further actions after that unknown walk. After the host change in [decision 0031](../../decisions/0031-interrupted-walks-may-be-superseded.md), a second attempt from `(3213,3282)` reached `(3213,3286)` and stopped with `unknown` / `no-route-in-observed-scene`: nothing observed was nearer the target, which is the designed hand-back to the caller. The interruption handling itself has not been seen to work live; it was only exercised in tests.
