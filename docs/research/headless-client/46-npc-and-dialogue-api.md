# NPC actions and the dialogue view

[Experiment index](README.md) · [Perception plan](../../plans/client-perception-view.md)

## Question

Can a script, through the durable client, talk to an NPC it can see and follow the conversation, with every result saying what was observed and nothing else? This turns the prototypes in [18](18-npc-dialogue.md) into the `player` surface of [decision 0017](../../decisions/0017-scripts-see-client-perception.md).

## What the client source and prototypes established

Checked against `lostcity/webclient/src/client/Client.ts` (read only):

- **An NPC click is one small packet.** `OPNPC1` to `OPNPC5` carry only the NPC's 16-bit index. The client sends no walk packet with it; the server walks the character to the NPC. A talk request can therefore take seconds.
- **Interface roles replace each other.** `IF_OPENCHAT` clears the main and side interfaces. `IF_OPENMAIN`, `IF_OPENSIDE` and `IF_OPENMAIN_SIDE` clear the chat. `IF_CLOSE` clears all three. `IF_OPENOVERLAY` is independent.
- **A page's text and speaker arrive before the interface opens.** `IF_SETTEXT` carries a component id and a newline-terminated string; `IF_SETNPCHEAD` carries a component and an NPC type id; `IF_SETPLAYERHEAD` only a component. Which page a component belongs to is decided by the interface's own component tree, from the client's interface archive.
- **Continue is sent once per page.** The client keeps a `resumedPauseButton` flag, set when it sends `RESUME_PAUSEBUTTON` (continue) and cleared on each interface open. Options are `IF_BUTTON` presses of the option component.

## Design

- **`player.dialogue()`** reports the open chat page: a `page` counter, the speaker (`npc` with its type id, `player`, or `none`), the lines the server set in arrival order, whether it can continue, and the options (`null`, a numbered list, or `incomplete` when an option has no text). The host adds the NPC's name from the client's definitions.
- **`player.interfaces()`** reports the interface open in each role (main, side, chat, overlay), by id only.
- **`player.interactNpc(target, option, signal)`, `continueDialogue(signal)`, `chooseDialogue(number, signal)`** send one request each and wait for the result the server shows. A request is `completed` only when a page opens, changes or closes. Otherwise it is `unknown`, and the outcome says whether a packet was sent. The host adds `talkTo(npc, signal)`, which finds the option the client labels `Talk-to`.
- **Definitions.** The tracker needs the interface archive to know a page's members, continue button and options. It loads in the background through the same verified asset path as map data. Packets that arrive earlier are replayed in order, so nothing is lost. Until then `dialogue()` is `unknown` and the actions refuse without sending.
- **Gating.** One request at a time. A request is refused while a walk is unresolved, and a person acting through the viewer during a request leaves it `unknown`.

## Live results (shared server, `test` character, Lumbridge)

`tools/headless-client/scripts/harass-hans.mjs` (stand still, wait for Hans in range, talk, wait 10 seconds, repeat) ran for 110 seconds through the real session. Four conversations were observed end to end. Each took about 12 seconds from request to the next one.

- `talkTo` on Hans, 10 tiles away: the server walked the character to him and the first page opened after about 5 seconds, with speaker `npc` and lines `Hans`, `Hello. What are you doing here?`. Later requests, with Hans already close, opened in under a second.
- The next page was a menu: `Select an Option` and three options, as in [18](18-npc-dialogue.md). The script chose option 1; Hans answered `Who, the Duke? He's in his study, on the first floor.` and the chat closed.
- Every request reported `completed`. The server's response is an ordering, not proof that a click caused it.
- The client's full interface archive decoded without error through the new TypeScript decoder, since the pages could be read at all.

## Limits and open concerns

- The first line of a page is the NPC's name, which the server sets as text. It is included in `lines` as shown.
- Only `completed` for Talk-to is defined. Other NPC options (attack, trade) report `unknown` because no result is defined for them.
- Menus where an option has no server text read `incomplete`, and choosing is refused. This was covered by a test, not seen live.
- Text that the client shows from other sources (quest journals, tutorial prompts, other interfaces) is not covered. `interfaces()` gives ids only; reading and pressing buttons in a main interface (such as a random event's choice) is not built.
- The player's own name appears in some pages. Recorded output masks it.
- The pause between conversations and one choice policy (first option) belong to the sample script, not to the client.
