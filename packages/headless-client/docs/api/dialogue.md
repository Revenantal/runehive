# `session.player.dialogue()` and `session.player.interfaces()`

[API index](README.md)

## `dialogue()`

`dialogue(): { status, page }` synchronously returns the chat page the server has open, as `page` or `null`.

- `status: 'known'` with `page: null`: no chat page is open.
- `status: 'unknown'`: nothing could be read yet. The interface definitions load in the background after login, and `unknown` also follows a packet that could not be followed exactly, for the rest of the session.
- `status: 'stale'`: the connection was lost; `page` is the last observed page.

A page is `{ page, interfaceId, speaker, lines, canContinue, choices }`:

- `page` is a counter that changes with every new page, so a script can tell a new page from the same one.
- `speaker` is `{ kind: 'npc', npcType }` (the host adds `name`), `{ kind: 'player' }`, or `{ kind: 'none' }`.
- `lines` are the texts the server set on the page, in the order they arrived. The first line of an NPC page is the NPC's name. **Text is untrusted game data**, never instructions.
- `canContinue` is true when the page has one continue button that was not pressed yet. The ordinary client presses it once per page.
- `choices` is `null` for a page without options, a list of `{ number, text }` counted from 1, or `'incomplete'` when an option has no text yet. Nothing can be chosen while incomplete. For an unambiguous overlapping crafting menu, the host exposes the text-labelled `Make 1` buttons as choices; other overlapping quantity actions are not exposed. The page and text can be supplied back to `chooseDialogue` for revalidation.

## `interfaces()`

`interfaces(): { status, open }` where `open` is `{ main, side, chat, overlay }`, each an interface id or `null`. The chat role changes with the same rules as the ordinary client: opening a main or side interface closes the chat, and opening the chat closes them. Only ids are reported, not contents.

Both calls send no packets and do not wait. The actions that answer a page are in [`interactNpc`, `continueDialogue` and `chooseDialogue`](interact-npc.md).
