# Decisions

[Documentation index](../README.md) · [Standards](../standards/README.md)

Short records of project decisions that are costly to reverse or that change a default. They answer "why did we do it this way?" long after the chat is gone. This is not the same as an agent's runtime decision records (the explanations the Approach layer stores), and it is not a [plan](../plans/README.md), which is the task of changing something.

## When to write one

- Adding a runtime dependency, or changing the architecture or a system doc in a way others rely on.
- Adding, changing, or relaxing a standard.
- Choosing between real alternatives, such as the SQLite driver or the schema library.

## Rules

- Copy the template, number it with the next free four-digit number, and give it a short kebab-case name.
- An accepted record is not edited except to mark it superseded. To change a decision, write a new record that supersedes it and link both ways.
- Keep it to a page. Link to the standard, system doc, or plan that carries the details.
- Statuses: `proposed`, `accepted`, `superseded`.

## Template

```markdown
# 0000. Title in plain words

- **Status:** proposed
- **Date:** 2026-01-01

## Context

What forced the decision, and what we considered.

## Decision

What we will do.

## Consequences

What gets easier, what gets harder, and what we must now do.
```

## Index

| Record | Status |
|---|---|
| [0001. TypeScript workspace with LostCity kept external](0001-typescript-workspace-with-external-lostcity.md) | Accepted |
| [0002. Pin LostCity sources to exact commits](0002-pin-lostcity-sources-to-commits.md) | Accepted |
| [0003. Commit to main using Conventional Commits](0003-commit-to-main-with-conventional-commits.md) | Accepted |
| [0004. Enforce quality with ESLint, Prettier, and strict TypeScript](0004-eslint-prettier-and-strict-typescript.md) | Accepted |
| [0005. Generate documentation status from front matter](0005-generate-docs-status-from-front-matter.md) | Accepted |
| [0006. Flat workspace layout](0006-flat-workspace-layout.md) | Accepted |
| [0007. Engineering standards defaults](0007-engineering-standards-defaults.md) | Accepted |
| [0008. One LostCity server at a time](0008-one-lostcity-server-at-a-time.md) | Accepted |
| [0009. Each headless client sends its own device id](0009-distinct-device-ids-per-client.md) | Accepted |
| [0010. Agents discover and share the world map](0010-discovered-shared-world-map.md) | Accepted |
| [0011. Walking uses last-observed evidence](0011-latest-observed-walking.md) | Accepted |
| [0012. Public walking is bounded, same-region and last-observed](0012-bounded-same-region-walking.md) | Accepted |
| [0013. Location interaction is opt-in, observed and one at a time](0013-bounded-location-interaction.md) | Accepted |
| [0014. The monitor runs the game client in each viewer's browser and lets viewers act](0014-viewer-side-client-and-shared-control.md) | Accepted |
| [0015. Use `ws` for the monitor's WebSocket endpoints](0015-websocket-dependency.md) | Accepted |
| [0016. Debug-only item grants through a separate elevated account](0016-debug-item-grants.md) | Accepted |
| [0017. Scripts see what the client perceives, not what it stores](0017-scripts-see-client-perception.md) | Accepted |
| [0018. Generated scripts run in a sealed child process, on Linux only](0018-sealed-child-process-for-generated-scripts.md) | Accepted |
| [0019. A bot service supervises bots and optionally starts one shared monitor](0019-bot-service-and-shared-monitor.md) | Accepted |
| [0020. Stored bot accounts live in a private, Git-ignored file](0020-private-bot-account-file.md) | Accepted |
| [0021. Event scripts react to host-evaluated triggers, in eight slots](0021-event-scripts.md) | Accepted |
| [0022. Preserve uncertain runs before reconnecting](0022-durable-recovery-barriers.md) | Superseded |
| [0023. Persist walking evidence and recover read-only after disconnect](0023-durable-walk-evidence.md) | Superseded |
| [0024. Persist chat write evidence without retaining message text](0024-durable-chat-evidence.md) | Accepted |
| [0025. Persist interaction intent by category and settle only on recognized evidence](0025-durable-interaction-evidence.md) | Accepted |
| [0026. List locations and ground items together and act on both with `interact`](0026-nearby-objects-and-ground-item-interaction.md) | Accepted |
| [0027. A debug item grant does not hold a recovery marker](0027-grants-do-not-hold-recovery-markers.md) | Superseded |
| [0028. Viewer input does not hold a recovery marker](0028-viewer-input-does-not-hold-recovery-markers.md) | Accepted |
| [0029. The navigation engine plans through doors and level changes](0029-navigation-engine-plans-transitions.md) | Accepted |
| [0030. Verify the build-area-clipped zone refresh window](0030-build-area-clipped-zone-refresh.md) | Accepted |
| [0031. A walk that loses scene evidence may be superseded by a fresh walk](0031-interrupted-walks-may-be-superseded.md) | Accepted |
| [0032. Walks may cross zones, hand over early, and step diagonally](0032-rolling-walks-and-diagonal-steps.md) | Accepted |
| [0033. Level changes use the client's own Climb options](0033-level-changes-by-client-option.md) | Accepted |
| [0034. Bound orphaned observation without cancelling the game action](0034-bounded-orphaned-observation.md) | Accepted |
| [0035. An interrupted walk does not block other actions](0035-interrupted-walks-do-not-block-other-actions.md) | Accepted |
| [0036. Retain the debug grant session briefly between requests](0036-idle-debug-grant-session.md) | Accepted |
| [0037. Track debug grants in durable recovery](0037-durable-debug-grant-recovery.md) | Accepted |
