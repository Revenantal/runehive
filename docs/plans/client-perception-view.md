---
title: "Build the client perception view"
status: in-design
milestone: M2
system: [headless-client-modules]
---

# Build the client perception view

[Roadmap](../roadmap.md)

<!-- status:start -->
- **Status:** In design
- **Milestone:** [M2 · Build the Headless Client](../milestones/headless-client.md)
- **System docs changed:** [Headless client modules](../system/headless-client-modules.md)
<!-- status:end -->

## Why

[Decision 0017](../decisions/0017-scripts-see-client-perception.md) says a script gets a read-only, plain-data view of what an ordinary client perceives, with per-field freshness, and not only a few hand-written helpers. Today the real client decodes 21 of the 69 server packet kinds, mostly to keep the scene fresh. A script sees its position and nearby map objects. Messages, experience and inventory changes are kept only as a host-side log. NPCs, ground items, skills, equipment, interfaces and dialogue exist only in the old experiments under `tools/headless-experiment/`.

This plan covers milestone stages 3 (reconnect reconstruction and state coordination) and 4 (reusable remembered places, inventory and skill evidence).

## Plan

Each slice is thin and finished before the next: a decoder from observed packets, a freshness rule, a plain-data accessor on `player`, tests with synthetic packets, and one live check against the shared server with the `test` account. Names and options appear only for things the character has observed (decision 0017).

1. **Inventory, equipment and skills.** Fold the existing evidence log into current state: backpack and worn items, skill levels and experience, each with `known`/`stale`/`unknown`. Resolve item names host-side for observed items only.
2. **Messages.** Game and chat messages as a bounded, ordered view with observation times.
3. **Nearby NPCs and ground items.** Decode NPC updates and ground-item packets; expose observed entities with position and freshness. Names and options only after an observation.
4. **Interfaces and dialogue.** Decode the interface packets the client does not read today; expose open interfaces, dialogue text and options, and typed continue and choose requests.
   - **Sample target: `harass-hans.mjs`.** Stand still until an NPC named Hans is in range, walk up and talk to him, wait 10 seconds, and repeat. It needs a new `player` action to talk to an observed NPC with an outcome that records whether a dialogue opened, plus reading and closing that dialogue, so it is the first end-to-end test of the NPC action and dialogue view. It reuses `npcs()` and the `walkTo` limits (own 8×8 zone), so it may need to wait for cross-zone walking when Hans is farther away.
5. **Reconnect reconstruction.** After a disconnect, rebuild the view from the fresh login state, mark everything from before as `stale`, and keep pending actions `unknown`.
6. **Remembered places and a chop sample.** A reusable remembered-place helper (search anchors, decision 0013) and a sample script that uses the view to find a tree, chop it and read the inventory and experience evidence.

Cross-cutting: the view crosses to a script as plain copied data and must not reveal unobserved terrain or definitions. Where a slice needs server behavior not yet seen, I will probe it live and write a short research note first.

## Done when

- A script can read the slices above through `player`, with per-field freshness.
- Each slice has synthetic tests and one recorded live check.
- The api-plan and script-reference docs match the implemented surface.
- No cache or definition table is reachable from the view.

## Out of scope

The sealed-child wall, which has its own [plan](sealed-script-execution.md), cross-region walking, and any model calls.

## Implementation

- **Slice 1 (inventory, equipment, skills): built.** `GameEvidence.container()`/`skills()` with freshness, `player.inventory()` and `player.skills()`, invalidation on disconnect or protocol failure, 4 new tests. Live check as `test`: backpack reported 3 items, worn known and empty, 21 skills with levels. Labels followed: skill `name`, `currentLevel` (server-reported, can be boosted) and `baseLevel` (client's own table) come from the package; item `name` is added by the host's `labelled-player.mjs` from the client's verified item definitions, only for observed items, with `names: 'unavailable'` until loaded. The values were not compared against the on-screen tabs by a person.
- **Slice 2 (messages): built.** `player.messages(after?)` returns the latest 100 game messages with a sequence number, a `missed` flag and freshness. Only game messages: public and private chat are not decoded yet. No timestamps; order is the sequence. Synthetic tests only so far.
- **Slice 3a (nearby NPCs): built.** `player.npcs()` with index, type, tile, and host-added name and options for observed types. The bit section and the extended-attribute section are parsed as the ordinary client does; type changes are applied, and an update that cannot be followed exactly makes the view `unknown`. Live check in Lumbridge: 15 NPCs (Hans, Cook, men, rats, an Imp) with the right options; over 30 seconds 8 moved, 5 left view and 4 entered, and the view stayed `known`. Not compared against the on-screen NPCs by a person. **3b (ground items) is next.**
- **Slice 3b (ground items): built.** `player.groundItems()` follows the client's add, remove, count and reveal rules per zone and lists only zones that received a full update and are still inside the server's 7×7-zone window, on the current level. Live baseline in Lumbridge: 5 items (Bronze arrow, Mind rune, Pot, Jug, Knife) with names. **Not verified live:** dropping and picking up an item, which is the case that exercises adds, removals and the reveal rule; the unit tests cover them. Picking up an item is an action and belongs with slice 4.
- **Slice 4 (interfaces, dialogue, NPC actions): built, first part.** `player.interfaces()`, `player.dialogue()`, and, with the `dialogue` grant, `interactNpc`, `continueDialogue`, `chooseDialogue`, plus the host's `talkTo`. The interface archive is decoded in the package ([research 46](../research/headless-client/46-npc-and-dialogue-api.md)); chat packets that arrive before it loads are replayed. **Live:** `harass-hans.mjs` ran for 110 seconds on the shared server and completed four full Hans conversations (talk, continue, choose option 1, continue until closed), repeating every ~12 seconds, then logged out cleanly. **Not built:** reading and pressing buttons in a main interface (needed for choice-style random events), NPC options other than Talk-to, picking up ground items, and reading public chat. Random events will be documented and scripted once the owner describes them.
