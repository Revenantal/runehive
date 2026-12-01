# 0010. Agents discover and share the world map

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

The earlier plan allowed an agent to start with a historical world map and labeled places. The targeted client has a local minimap but no built-in full-world map. The owner wants exploration to include learning the geography and names of places, not just the mechanics found there. We considered a preloaded map and an outline of unexplored terrain; both would reveal knowledge before an ordinary observation supports it.

## Decision

Start with no supplied world map, terrain, place names or points of interest. Unobserved terrain remains unknown, not a coarse outline or a walkable/blocked claim. Agents discover and chart places from ordinary-player observations; an area name, shop label or pin must be supported by the relevant evidence, with its spatial scope and uncertainty. For example, hearing a town name does not automatically establish the boundaries of that town.

Agents may share evidence-backed map discoveries; an individual can therefore use another agent's observations without visiting personally. The Control Center renders and lets people navigate this shared discovered map, including fog and discovery evidence. Internal client assets may support protocol, rendering or collision calculations only behind a perception boundary: neither the agent nor map API or frontend may learn unexplored geography from them.

## Consequences

Exploration and map construction become first-class, persistent capabilities; maps and labels are no longer starting knowledge. Perception, data retention, floor/visibility rules and routing across unknown terrain need research and tests. Rendering must avoid leaking hidden geometry through tile images, API responses or client downloads. World changes, stale evidence and shared discoveries require revision and provenance. Human map interactions remain advisory, not automatic gameplay commands. See [discovered world map](../system/discovered-map.md).
