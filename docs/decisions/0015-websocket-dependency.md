# 0015. Use `ws` for the monitor's WebSocket endpoints

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The viewer-side client needs a WebSocket for ordinary asset requests, and shared control needs one for each viewer's outgoing bytes. Node 24 has no built-in WebSocket server. A hand-written upgrade and framing implementation would be security-sensitive code on a port that may be exposed.

## Decision

Add `ws` 8.23.1 as an exact runtime dependency, with the owner's approval. It is MIT licensed, supports Node 24, was released in November 2026, has no hard dependencies or install scripts, and does not bundle types. Optional native add-ons are not installed. The production audit reports no vulnerabilities; the full audit reports seven moderate advisories in the existing development linter chain. Checklist: [dependencies](../standards/dependencies.md).

## Consequences

Both endpoints share one reviewed implementation with enforced payload limits. The package has no types, so the endpoints live in `.mjs` tools rather than typed packages. Updates follow the usual dedicated `build(deps)` commits.
