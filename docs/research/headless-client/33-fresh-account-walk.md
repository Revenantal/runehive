# Fresh-account bounded walk probe

[Experiment index](README.md) · [Refresh comparison](32-refresh-after-tree.md) · [First formal slice](../../milestones/headless-client.md#first-formal-slice-one-session-and-a-bounded-walk)

## Authorization and success criterion

The owner approved creating one fresh disposable ordinary-player account through normal registration for a bounded walk check. The host generates an account name and password in memory and attempts one login. It never prints or writes either value, and makes no retry. A cryptographically random name and password make a collision unlikely but are not independent proof that an account did not previously exist. Ordinary server-side account registration is normal game runtime state; the probe does not inspect account databases or modify server source or configuration. A newly created character may start in the tutorial; do not bypass it or invent game knowledge.

After login, require ordinary permissions, a known position, verified ordinary-client assets for the current region and its eight neighbors, a complete ordered scene journal, and all 49 expected active zones followed by a player update. Apply the internal candidate reconstruction and its conservative masks; the one experimental verifier is a source-derived bounded check, not a general live-scene guarantee. Choose **one cardinally adjacent tile in the same observed 8-by-8 zone** for which the candidate grid admits a one-step route. Record the actual starting tile, destination, zone and exact criterion before sending. If login, ordinary permissions, asset loading, position or the specified scene checks fail, send nothing. Random credential generation is not an independent account-uniqueness check, as noted above. No route is not proof that the game is blocked.

Send at most one ordinary walk request through the formal movement controller. Success means a later supported player update reports the exact destination. Timeout, unexpected movement, invalidation or disconnect is `unknown`, not evidence of blockage or cancellation. Do not retry or send a follow-on game action; close the local transport after the bounded observation without claiming logout or that activity stopped. No game interaction, item grant, administrative operation or second server is authorized. One success would be evidence for that route and build, not general navigation or a public movement API.

## Observed result

The shared service reported `remote (held by devserver)`; no server was started. One generated disposable account logged in as an ordinary player. After the required 49 zone resets, player-update boundary and verified asset loads, the experimental source-derived verifier admitted a candidate. The observed start was `(3094, 3106, level 0)` and the selected cardinal neighbor was `(3093, 3106, level 0)` in the same zone. The probe sent one walk request through the internal formal movement controller and received `completed / arrival-observed`; the final position observation matched the destination. The local socket was then closed without another game action. The credentials were generated in memory and were not printed or saved by the probe.

This validates only that one bounded sequence against the running world. It is not proof of new-account uniqueness, general scene correctness, unrelated activity cancellation, or a clean logout. There is no public movement wrapper.

## Boundary limitation discovered afterward

In the pinned engine's `World.processClientsOut()`, `player.updatePlayers()` is called before `player.updateZones()` in each tick. A player-update packet after a set of refreshes is therefore evidence that those earlier updates were delivered, but does **not** fence zone updates from the current tick that may be sent afterward. The probe's 49-reset-plus-later-player-update condition was an experimental heuristic, not proof that its candidate was fully current at send time. A successful arrival does not validate that assumption or guarantee the route was collision-free when the request reached the server.

The one-off action probe is not retained as a runnable approved sample. The internal movement scene provider continues to reject candidates by default; no production verifier or public movement capability is authorized by this result. A safe protocol fence, another defensible synchronization strategy, or a narrower explicitly accepted risk model remains to be established before promotion.
