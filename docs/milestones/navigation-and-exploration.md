---
id: M4
title: "Add map navigation and exploration"
delivers: "An agent can chart observed areas and investigate a discovered destination."
depends_on: [M3]
design: []
builds:
  - { name: "Observed map, fog, and point-of-interest discovery", system: discovered-map, status: in-design }
  - { name: "Route planning and blocked-movement detection", system: architecture, status: in-design }
  - { name: "Shop investigation hand-off to Execution", system: architecture, status: in-design }
---
# Add map navigation and exploration

[Roadmap](../roadmap.md)

<!-- status:start -->
- **Status:** In design (from its builds)
- **Depends on:** [M3](execution.md)

**Builds**

| Component | System doc | Status |
|---|---|---|
| Observed map, fog, and point-of-interest discovery | [Discovered world map](../system/discovered-map.md) | In design |
| Route planning and blocked-movement detection | [Architecture and Repository](../system/architecture.md) | In design |
| Shop investigation hand-off to Execution | [Architecture and Repository](../system/architecture.md) | In design |

**Plans** (revisions to this milestone's builds)

No plans yet. Add one in `docs/plans/` when something needs to change (see the [plans guide](../plans/README.md)).
<!-- status:end -->

## Goal

Make the agent able to chart ordinary observations, explore unknown areas and investigate an evidence-backed destination without an injected starting map.

## Objectives and plan

- Define and verify the ordinary-player perception boundary, fog and collision safety; client assets must not expose unobserved terrain, placements or labels.
- Chart only supported observations, with evidence and unknown areas; associate names and pins only within the scope their sources support.
- Plan bounded routes through supported coverage, explore unknown boundaries cautiously, and report uncertainty without treating no observed progress as a proven blockage.
- Pass a discovered local interaction to [Execution](execution.md). Use a shop as an example and emit observed stock and location.
- Coordinate with [M5](discovery-memory.md) for durable evidence and map projections, [M8](control-center.md) for the navigable website map, and [M9](multiple-agents.md) for multi-agent sharing. Those capabilities are not prerequisites for the first local mapping slice.

## Done when

Starting without a supplied world map or place labels, the agent charts supported observations and preserves fog for unknown areas. Given an evidence-backed local destination or exploration boundary, it navigates using supported coverage, finds and opens a shop through ordinary interaction, and reports what the interface shows. Choosing what to investigate is part of the [Approach milestone](approach.md); durable sharing and website rendering are staged in later milestones.
