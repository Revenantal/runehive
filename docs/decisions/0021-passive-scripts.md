# 0021. Passive scripts react to host-evaluated triggers, in eight slots

- **Status:** accepted
- **Date:** 2026-12-03

## Context

An active script does one job at a time, such as cutting trees. Things the active script did not plan for, like another player saying the character's name, a Strange box in the backpack or a fight, would otherwise have to be polled for inside every active script. The owner wants scripts that react to conditions, without the system filling up with thousands of them.

## Decision

- **Passive scripts** are committed or generated scripts in `tools/headless-client/passives/<category>/`. Each exports `passive` metadata (label, description, `priority` of `normal` or `emergency`, a `trigger`, cooldowns, a run-time limit and an action budget) and `run(player, signal, event)`.
- **Triggers are data, and they are few.** The host evaluates the declared trigger against what the character perceives; the script never polls, and there is no generic "when any condition" trigger. New kinds are added to the host code. Today: `public-chat-mention` (another player's public line contains this character's name) and `inventory-gain` (a named item's count in the backpack rises, such as Bones).
- **One handler per trigger target.** Only one equipped passive may watch the same target: one for the name mention, and one per item name. Equipping a second is refused (`TRIGGER_TAKEN`), so two handlers never fight over an event.
- **Eight slots per bot.** A viewer equips and unequips passive scripts from the monitor; equipping a ninth is refused. Equipped sets are not remembered across a bot restart.
- **Open by design.** What a handler may do is not restricted by its trigger: a bone handler may use any action the character has. `priority` is the script's own choice, any number of `emergency` handlers may be equipped within the slots, and the host adds no rolling firing ceiling. This is deliberate, so a model can learn what works.
- **One handler at a time**, and the host gates every action so a handler and the active script never overlap on the one session. `normal` waits for the active script's in-flight action to finish. `emergency` aborts it first, so its outcome is `unknown`. While a handler runs, the active script's next action waits.
- **Limits a script declares for itself.** Cooldowns (overall and per speaker), a run-time limit and an action budget are metadata in the script, with defaults and bounds the host checks. The name-reply sample declares only a three-second gap and no per-speaker limit. Its reply is generic and names no one, so two bots that name each other do not set each other off.
- Handlers cannot start or stop scripts or equip others, and they run in the worker like active scripts do until the [sealed wall](0018-sealed-child-process-for-generated-scripts.md) is wired in.

## Consequences

- Combat and low-health triggers need new perception and new trigger kinds first. They are planned, not built.
- What a finished emergency handler does to the active script (stop it or resume it) is not decided; today a handler never changes the active script.
- Generated passive scripts must run through the sealed wall once generation exists.
