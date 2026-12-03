# One local journey through the trusted script host

[Experiment index](README.md) · [Navigation engine](../../system/headless-client/engines/navigation.md)

**Date:** 2026-12-03. The ordinary-player `adrian` account connected to the existing remote world through the bot service, with the monitor, debug mode and dev grants enabled. No grant was sent. The revision of the remote world was not independently established.

The fixed `navigation/local-probe.mjs` sample attempted a bounded adjacent `navigateTo`. From the observed position `(3222, 3220, level 0)`, the monitor recorded a movement request to `(3222, 3221, level 0)` and a `completed`, `arrival-observed`, `requestSent: true` outcome. The script then reported `Local navigation arrived`. The bot was stopped after the probe and the service reported logout `closed`.

This is one observed short local walk through the integrated trusted-script journey path. It does not establish door handling, multi-zone or multi-region travel, longer-distance planning, recovery from an in-flight interruption, behavior under dynamic scene changes, or the safety of a town-to-town journey. The dev-grant-enabled configuration is not clean production evidence even though no grant was sent.
