# 0030. Verify the build-area-clipped zone refresh window

- **Status:** accepted
- **Date:** 2026-12-03
- **Extends:** [0012](0012-bounded-same-region-walking.md)

## Context

Decision 0012 requires 49 refreshed zones around a character before trusting a candidate movement scene. The pinned server's `BuildArea.rebuildZones` clips its seven-by-seven active-zone window to the 104-by-104 build area, so the expected window can contain fewer than 49 zones near a build-area edge. The remote server revision is not independently verified. A clipped window is not evidence that unrefreshed zones, unseen terrain or a route outside the current conservative scene are safe.

## Decision

For refresh verification, calculate the exact candidate active-zone window from the current observed build-area origin, the observed center zone and level, clipped to the build area. Require every expected zone's reset and a subsequent player-update boundary; reject missing, unexpected or wrong-level resets, incomplete histories and invalid coordinates. This replaces the fixed count in 0012 with the exact clipped count, while retaining its last-observed, current-scene and perception limits.

This change does **not** permit zone or region crossings: the candidate still masks tiles outside the current zone. At the time of this decision the journal also invalidated on a zone change; subsequent work records adjacent shifts and requires fresh evidence, as documented in [research 55](../research/headless-client/55-zone-transition-continuity.md). That work has synthetic tests but is not yet live-verified. Neither change establishes the remote server's behavior or makes cache data discovered.

## Consequences

Synthetic tests cover central and clipped windows, missing and unexpected resets, and malformed coordinates. A later zone-continuity change needs separate reconciliation, freshness, uncertainty and live verification; see [research 55](../research/headless-client/55-zone-transition-continuity.md).
