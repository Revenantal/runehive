# `session.player.interactNpc`, `continueDialogue`, `chooseDialogue`

[API index](README.md)

Present only when the host grants `dialogue` to `openHostSession`. The host's wrapper also adds `talkTo(npc, signal)` for an NPC from `npcs()`: it finds the option the client labels `Talk-to` and calls `interactNpc` with it, or refuses with `option-unavailable` without sending.

```ts
const hans = player.npcs().npcs.find((npc) => npc.name === 'Hans');
const outcome = await player.talkTo(hans, AbortSignal.timeout(60000));
```

## `interactNpc(target, option, signal)`

Sends one numbered option (1 to 5) for an NPC currently in view. `target` is `{ index, type }`, and both must still match what `npcs()` reports. The server walks the character to the NPC, which can take many seconds, so the deadline comes from the script's signal. It resolves as `completed` with reason `dialogue-opened` when a new chat page opens. Other options (attack, trade) have no defined result and report `unknown`.

## `continueDialogue(signal)`

Presses the open page's single continue button, once per page. Completes as `dialogue-advanced` when a different page opens, or `dialogue-closed` when the chat closes.

## `chooseDialogue(number, signal, expected?)`

Presses option `number` (from 1) on the open page, once per page. Refused unless every option has text. Optionally pass `{ page, text }` from the observed dialogue choice; the host refuses without sending if the current page counter or choice text differs. This protects a queued action from selecting a different visible choice, but does not prove the server performed it. Completes the same way as `continueDialogue`.

## Outcomes

Each call resolves to `{ status, reason, requestSent, page }`. `status` is `completed` only when the expected page change was observed; otherwise `unknown`. `requestSent` says whether a packet may have reached the server. `page` is the dialogue page open when the call returned. Refusals that send nothing (`requestSent: false`): `cancelled`, `action-in-progress`, `movement-unresolved`, `dialogue-unavailable`, `npcs-unavailable`, `npc-unavailable`, `option-unavailable`, `continue-unavailable`, `choice-unavailable`, `choice-changed`, `choice-already-sent`. After a send, `unknown` reasons are `no-response-observed` (deadline or cancellation), `human-input-observed`, `session-lost` and `send-failed`.

One request runs at a time. A completed result is an ordering of events, not proof that the click caused it.
