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

## Strange boxes (2026-12-02)

**Owner-reported:** Strange boxes appeared in the backpack and replicate gradually, filling free slots. Opening a box presents a rotating box with a question and several answer buttons. The owner described selecting the shape matching a requested colour (or vice versa), and said all boxes must be solved to clear them and receive a prize. The replication interval was estimated at around a minute, not measured. The owner noted that this kind of puzzle interface also appears in some quests and puzzles; shops and banks are different interfaces.

**Observed:** The monitor recorded a `Strange box` appearing in free backpack slots along with the messages “Oh dear, you have taken so long that the cube has replicated.” and “You will need to solve this one too to get the reward.” A human used an inventory option, opening main interface 6554, and pressed an interface button. Afterwards, the server reported “You have completed this cube, but there are more for you to do.”; one recorded completion was followed by a box disappearing from a backpack slot. These are ordered observations, not proof of general event mechanics or a reward.

A screenshot supplied by the owner showed a rotating 3D box, the question “Which shape is Red?”, and three labeled choices: Square, Triangle and Halfmoon. On a later human-opened box, a passive replay showed three `IF_SETOBJECT` updates, then `IF_SETTEXT` packets setting the question to “What colour is the Circle?” and the choices to Red, Blue and Yellow, before main interface 6554 opened. Inspection of the verified client interface archive for that already observed interface showed that its three clickable buttons are **graphic components**, while the three visible labels are separate text components. A generic assumption that each clickable component contains its own label would not represent this screen correctly.

**Replay check:** Feeding the recorded ordinary-player packets and verified client archive through the new main-interface tracker produced interface 6554, the question and three labels, three graphical buttons, their relative bounds and the three server-reported object IDs. Their positions matched the observed button-and-label layout. This was a passive replay, not a model-rendering check. The object IDs do not tell a script what the rendered shapes and colours look like.

**Live inventory action:** With the owner's approval, a trusted probe used the observed Strange box's client-labeled Open option. It sent one inventory request, observed main interface 6554 open, and reported `completed` / `main-changed`. No answer button was pressed. Walking assets were unavailable at this character's position; the probe did not move. The button action itself has synthetic tests but has not yet been checked live.

**Solver stall (2026-12-02):** The monitor observed the script open interface 6554, then stop after its complete-view deadline. Overlay 6568 was also open; the tracker withheld all main components whenever any overlay was present. The pinned graphical client draws the main modal after the overlay and builds main-area menu options for the modal, so the tracker now treats the modal independently of that overlay. Other uncertain component visibility still makes the view incomplete. No answer was sent during this stalled run.

**Live solver check:** After the overlay fix, the monitor recorded two answer requests followed by main-interface closes, completion messages, and removal of the respective Strange boxes from observed backpack slots. The owner also reported it worked well. A third opening request was interrupted when the owner stopped the script; its outcome remains unknown and does not establish a solver failure. The observations support these two examples, not correctness for every model combination or uninterrupted clearing of a full inventory.

**Replication during solving:** A later monitor run recorded a completion message, one Strange box appearing in slot 0, and one disappearing from slot 11. The total did not decrease, and the solver stopped after its aggregate-count check timed out. After the owner restarted it, the monitor recorded further completions and ultimately an observed empty box inventory and an uncut sapphire appearing. This ordered evidence does not prove the reward's cause. The solver now waits for a decrease in the selected slot rather than the aggregate, so a new box in a different slot does not mask that observation; this change has synthetic tests but has not been verified live. A slot change is evidence, not proof of causation.

**Not yet verified live:** all model-to-shape combinations, the precise replication interval and reward causality. Interface IDs and component definitions are revision-specific observations, not general facts about other interfaces.
