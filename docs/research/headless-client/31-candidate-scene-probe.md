# Candidate scene pipeline probe

[Experiment index](README.md) · [Scene engine](../../system/headless-client/engines/scene-collision.md)

## Goal and criterion before running

Using the existing shared vanilla server and the already approved disposable ordinary-player account, open one session, observe its initial rebuild, player updates and zone refreshes, and load the region and neighboring assets from ordinary client cache endpoints. Run the in-progress TypeScript journal, projection and collision-coverage pipeline against those inputs. Success for this read-only **pipeline check** requires known current position, an available ordered journal, verified assets and a candidate grid with a reported number of unmasked cells. Capture a snapshot only after a subsequent player-update boundary; if required state is unavailable, a zone decoder fails, the player leaves the initial zone, a timed change appears or the session disconnects, stop with `unknown`. No movement or interaction is requested. Close the local connection without claiming that it cancels or ends any previous game activity.

A candidate is not an independently verified live scene, and this check does not authorize a walk. In particular, a passive login after the earlier tree interaction cannot establish what happened during the unobserved gap or prove that a changed location survived a refresh. A graphical-client comparison or a separately bounded live change/refresh experiment remains necessary. No account data or fetched assets are retained.

## Result

On 2026-11-30 the one-server status was `remote (held by devserver)`. The formal session observed `(3245, 3259, level 0)`, 49 zone resets, zero decoded location changes, and 15 candidate player-update boundaries. After verified assets were loaded, the internal pipeline returned a candidate for 49 zones with 277 unmasked walkable cells. The probe requested no movement, interaction or logout and closed the local connection.

This confirms that the current input pipeline can assemble one candidate from real ordinary-client traffic. It does **not** independently verify the candidate, the correctness of any route, or a changed location surviving refresh: no location change was received during this run. A cell counted as unmasked is merely not excluded by this model, not proof that the game will accept walking there. The scene journal is session-bound and became stale on closure. Reproduce with `tools/headless-experiment/demos/formal-scene-probe.mjs`, the approved account and host supplied privately, and no credentials in files or logs.
