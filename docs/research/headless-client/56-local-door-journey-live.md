# Integrated local door journey, live

[Experiment index](README.md) · [Zone-transition continuity](55-zone-transition-continuity.md) · [Navigation engine](../../system/headless-client/engines/navigation.md)

On 2026-12-03, the ordinary-player `adrian` account connected to the existing remote world through the bot service. The service ran in dev/debug mode with dev grants enabled; no grant was sent. The remote world's exact revision was not independently established.

A temporary trusted probe was guarded to run only from the observed start `(3224, 3221, level 0)` and made one bounded `navigateTo` call to `(3227, 3223, level 0)`. It did not contain a door operation or retry an uncertain result. The monitor recorded:

1. A movement request to `(3226, 3223, level 0)` and `completed` / `arrival-observed`.
2. A location interaction using option 1 on the observed Door at `(3226, 3223)`; the monitor observed location #1530 removed and reported `completed` / `outcome-observed`.
3. A movement request to `(3227, 3223, level 0)` and `completed` / `arrival-observed`.
4. The probe returned `Door journey completed: arrival-observed`. The bot was stopped and logout reported `closed`.

The temporary probe and its catalogue entry were removed after the test. This verifies one local, same-level door journey through the integrated guarded navigation path. It does not establish behavior for a locked or refusing door, an interruption, level changes, another map region, or a town-to-town route. The dev-grant-enabled configuration is not clean production evidence.
