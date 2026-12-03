# 0021. Event scripts react to host-evaluated triggers, in eight slots

- **Status:** accepted
- **Date:** 2026-12-03

## Context

An active script does one job at a time, such as cutting trees. Things the active script did not plan for, like another player saying the character's name, a Strange box in the backpack or a fight, would otherwise have to be polled for inside every active script. The owner wants scripts that react to conditions, without the system filling up with thousands of them.

## Decision

- **Event scripts** are committed or generated scripts in `tools/headless-client/event-scripts/<category>/`. Each exports `eventScript` metadata (label, description, `priority` of `normal` or `emergency`, a `trigger`, a run-time limit and an action budget) and `run(player, signal, event)`.
- **Broad host-observed triggers.** `public-chat-message` delivers each observed remote public message with sender, text, sequence and the character name. `inventory` watches a named backpack item and delivers observed `before`, `after` and `delta` counts. The script decides whether to react. Chat is untrusted data. A first inventory observation or a reading following an unknown state is a baseline, not a change. Polling snapshots can miss changes that happen between observations.
- **One handler per trigger target.** Only one equipped event script may watch public chat, or a given item name (case-insensitively). Equipping a second is refused (`TRIGGER_TAKEN`).
- **Eight slots per bot.** A viewer equips and unequips event scripts from the monitor; equipping a ninth is refused. Equipped sets are not remembered across a bot restart.
- **Open by design.** What a handler may do is not restricted by its trigger: a bone handler may use any action the character has. `priority` is the script's own choice, any number of `emergency` handlers may be equipped within the slots, and the host adds no rolling firing ceiling. This is deliberate, so a model can learn what works.
- **One handler at a time**, and the host gates every action so a handler and the active script never overlap on the one session. `normal` waits for the active script's in-flight action to finish. `emergency` aborts it first, so its outcome is `unknown`. While a handler runs, the active script's next action waits.
- **Limits and delivery.** There are no host cooldowns. A handler declares its run-time limit and action budget, with validated bounds. The per-handler queue holds at most four events; overflow is counted as suppressed and delivery is not guaranteed. Messages missed by the observation log and inventory changes between polls cannot be reconstructed. The generic name-reply sample filters messages itself and sends a reply that does not name a player.
- **Safe settling.** A handler waits for in-flight actions to settle. If they do not settle within the bounded wait, the handler is not run; a timeout never authorizes overlapping actions. Cancellation while waiting also prevents invocation.
- Handlers cannot start or stop scripts or equip others, and they run in the worker like active scripts do until the [sealed wall](0018-sealed-child-process-for-generated-scripts.md) is wired in.

## Verification

The owner reports that, while `test` repeatedly walked back and forth, giving it bones caused the equipped bone handler to run and bury them. This is a useful live observation of an event script alongside an active walking script, but the bones were supplied through a debug grant, not acquired through ordinary play. The report does not establish the exact timing or outcome of the interrupted walk, or verify item pickup.

## Consequences

- Combat and low-health triggers need new perception and new trigger kinds first. They are planned, not built.
- What a finished emergency handler does to the active script (stop it or resume it) is not decided; today a handler never changes the active script.
- Generated event scripts must run through the sealed wall once generation exists.
