# Ordinary-client local map loading

[Experiment index](README.md) · [Minimap perception](35-minimap-perception.md) · [Navigation design](../../system/headless-client/engines/navigation.md)

## Question

Which map regions does the pinned graphical client request for its local build area, and how does that compare with the experimental headless nine-region loader?

## Source observations

The engine's `BuildArea.rebuildNormal()` defines a 13-by-13 area of 8-by-8 zones (104-by-104 tiles). Its `REBUILD_NORMAL` encoder sends the center zone coordinates. In the pinned browser client's `Client.ts`, the rebuild handler computes the 64-by-64 map-region indices intersecting that build area and requests the corresponding ordinary ground and location files. Depending on alignment this selects four, six or nine region indices; some tutorial-specific indices are deliberately skipped, and absent files are handled separately. After building a scene the graphical client also queues a perimeter of map files for prefetch, with special tutorial behavior. Loaded or prefetched assets are not proof that their contents were displayed to the player.

By contrast, the headless `loadStaticAssets()` experiment unconditionally requests the player's entire 64-by-64 region and all eight neighbors to build a conservative collision grid. That is our experimental strategy, not a claim about the server transmitting nine regions or the normal player observing nine regions. It currently fails closed if any of the nine files is unavailable. The collision grid and unseen-anchor coverage code both require nine regions, so changing the loader alone would be unsafe and is not yet done.

An internal `graphicalBuildRegions()` helper now computes the pinned client's rebuild selection, including its source-specific tutorial skips, from a synthetic rebuild packet. Unit tests cover four-, six- and nine-region alignment, the tutorial skip and invalid inputs. It does not download assets, implement prefetch, establish client/cache availability, or define what an agent sees. Its results are not connected to movement authority.

## Consequences

Prefer ordinary-client local scene construction and incremental observations over an all-neighbor assumption, while preserving edge-footprint and unknown-coverage safety. A later replacement must prove which neighboring assets are required for any admitted step, treat absent/unsupported areas as unknown, enforce the discovery-first perception boundary, and test information-flow side channels. It must not expose unobserved assets merely because the graphical client loads or prefetches them. The exact visible area and collision knowledge remain unverified.

The owner wants agents to try reasonable local routes, notice real obstacles, safely backtrack and share evidence-backed route discoveries rather than receiving a precomputed world route. A failed local calculation or timeout alone is not an observed wall or evidence that a prior action stopped. Successful historical paths are revisable observations, not guarantees about the current world. No live gameplay was performed for this source review.
