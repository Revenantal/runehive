# Implemented API

[Package overview](../../README.md)

## Host-owned session

- [`createHostTransport(socket)`](create-host-transport.md) — adapt a Node duplex stream.
- [`openHostSession(transport, inputs, signal, options?)`](open-host-session.md) — attempt one ordinary-player login; optionally grant walking.
- [`session.prepareWalking(signal)`](prepare-walking.md) — load and validate region assets for walking.
- [`session.keepAlive(signal)`](keep-alive.md) — send one keepalive; host schedules it.
- [`session.requestLogout(signal)`](request-logout.md) — request logout and observe whether the connection closes.
- `session.drainEvidence()` — host-only: the server's messages, experience and slot changes since the last call, or `null` once the log is lost. For the monitor; never given to scripts.
- [`session.sendHumanInput(packets, signal)`](send-human-input.md) — forward a person's validated intent packets through the same writer; marks pending bot actions unknown.
- [`session.close()`](close.md) — close the local transport without claiming logout.

## Script-facing capabilities

These methods are called on the `player` object supplied to trusted scripts; they are not HTTP endpoints or visual interfaces. Availability depends on the host's grants. See the linked contracts for freshness, side effects and uncertainty. Optional [readable script helpers](script-helpers.md) wrap these primitives without replacing them. Use [script validation and formatting](script-validation.md) to check script source without executing it.

- [`session.player.position()`](position.md) — read the most recent supported position observation.
- [`session.player.isIdle()`](is-idle.md) — conservative activity evidence; stationary state remains unknown.
- [`session.player.localHitmarks(after?)`](local-hitmarks.md) — read bounded local hitmark evidence without attributing an attacker.
- [`session.player.localAnimation()`](local-animation.md) — read the last explicit local animation instruction, not a current idle state.
- [`session.player.runEnergy()`](run-energy.md) — read the last reported whole-percent run energy, not run mode.
- [`session.player.runMode()`](run-mode.md) — read the server's persistent walk or run setting.
- [`session.player.setRunMode(mode, signal)`](set-run-mode.md) — request walking or running through the controls button; present only when the host grants `dialogue`.
- [`session.player.setBankMode(mode, signal)`](set-bank-mode.md) — select Item or Note withdrawal mode in the recognized open bank.
- [`session.player.containers()`](containers.md), [`session.player.scrollContainer()`](containers.md) and [`session.player.interactContainer()`](containers.md) and [`session.player.withdrawX()`](containers.md) — read, locally scroll and use item grids such as a bank through conservatively clickable slots; present only when the host grants `dialogue`.

- [`session.player.inventory()`](inventory.md) and [`session.player.skills()`](skills.md) — read the last server-reported backpack, worn items, and skill levels, each with freshness.
- [`session.player.levelChanges(after?)`](skills.md) — read bounded observed base-level changes, with a gap flag.
- [`session.player.messages(after?)`](messages.md) — read the game messages the server sent, in order, with a gap flag.
- [`session.player.say(text, signal)`](say.md) — send one public chat message (host-granted).
- [`session.player.publicChat(after?)`](public-chat.md) — read public chat lines the graphical client would show, with sender names.
- [`session.player.npcs()`](npcs.md) — read the NPCs the server reports in view, with type, tile and the client's name and options.
- [`session.player.groundItems()`](ground-items.md) — read the item stacks on the ground in the zones the server keeps in sync, with the client's names.
- [`session.player.dialogue()`](dialogue.md) and [`session.player.interfaces()`](dialogue.md) — read the open chat page and which interfaces are open.
- [`session.player.interactNpc()`](interact-npc.md), [`session.player.continueDialogue()`](interact-npc.md), and [`session.player.chooseDialogue()`](interact-npc.md) — talk to an NPC and answer a page; present only when the host grants `dialogue`.
- [`session.player.talkTo()`](interact-npc.md) — bot-host helper that selects an observed NPC's `Talk-to` option.
- [`session.player.mainInterface()`](main-interface.md), [`session.player.pressMainButton()`](main-interface.md), [`session.player.interactInventory()`](main-interface.md), and [`session.player.useInventoryOnInventory()`](main-interface.md) — inspect a main interface and request checked backpack or interface actions.

- [`session.player.walkTo(destination, signal)`](walk-to.md) — one short same-region walk; present only when the host grants walking.
- [`player.navigateTo(destination, signal)`, `navigationProgress(after?)`, and `cancelNavigation()`](navigate-to.md) — experimental active-script local navigation, progress and asynchronous cancellation; also available to opt-in sealed samples.
- [`player.devGive(item, count, signal?)`](dev-give.md) — opt-in debug-only grant via a separate staff account.

- [`session.player.nearbyLocations()`](nearby-locations.md) and [`session.player.interact(location, option, signal)`](interact.md) — list observed nearby locations and perform one option; present only when the host also grants `interaction` ([decision 0013](../../../../docs/decisions/0013-bounded-location-interaction.md)).
- [`session.player.nearbyObjects(filter)`](nearby-objects.md) — list nearby locations and dropped ground items together, optionally by `kind`; `interact` accepts either; present under the same grant.

Public walking is bounded and same-region ([decision 0012](../../../../docs/decisions/0012-bounded-same-region-walking.md)); interaction is limited to one location option at a time. This is not a sandbox: passing the read-only view does not isolate arbitrary code from its execution environment.
