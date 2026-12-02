# Random events

[Experiment index](README.md) · [Perception plan](../../plans/client-perception-view.md)

The owner describes random events as anti-bot measures with a success state, involving timely interaction with a relevant person or object. This note separates their account from client observations; it does not assume every event behaves identically.

## How events are recorded now

The monitor's host observer (`tools/headless-client/world-observer.mjs`, event type `world`) polls observed NPCs, dialogue, interfaces and position every 250 ms. It reports newly visible NPCs within five tiles, observed dialogue changes, interface changes, and position jumps over 15 tiles or between levels. It reads views only and sends nothing. Polling can miss transient changes, NPCs already in view or initially lacking a tile, and dialogue between polls; a position jump does not establish its cause. Unknown or stale views break the relevant comparison. Event timestamps are monitor observation times, not necessarily server event times.

## Event 1: the mysterious old man (2026-12-02)

**Owner-reported, not observed by the bot:**

- The owner reports that ignoring the Mysterious Old Man led to a teleport to a random map location, rather than receiving a box.
- The exact trigger, response window and success action for this particular occurrence remain unverified.

**Observed by the bot (monitor event log, character running an unrelated walk-loop script):**

- The monitor subsequently reported the character at (2613, 3208) on level 1. This position alone does not establish how the character arrived there.
- The old man's appearance and any dialogue were not captured by the previous monitor instrumentation. The new polling-based `world` events may help on a later occurrence, but do not guarantee capture.

**Not known yet:** how the old man appeared, what he said, which options existed, the time limit, what the item was, what makes the outcome a teleport instead of the item, and how to return. The next occurrence should be left to run with the monitor open, with a note of what was done and when.
