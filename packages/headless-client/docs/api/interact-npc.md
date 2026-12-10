# `session.player.interactNpc`, `continueDialogue`, `chooseDialogue`

[API index](README.md)

Present only when the host grants `dialogue` to `openHostSession`. The host's wrapper also adds `talkTo(npc, signal)` for an NPC from `npcs()`: it finds the option the client labels `Talk-to` and calls `interactNpc` with it, or refuses with `option-unavailable` without sending.

```ts
const hans = player.npcs().npcs.find((npc) => npc.name === 'Hans');
const outcome = await player.talkTo(hans, AbortSignal.timeout(60000));
```

## `interactNpc(target, option, signal, policy?)`

Sends one numbered option (1 to 5) for an NPC currently in view. `target` is `{ index, type }`, and both must still match what `npcs()` reports. The host must also provide `dialogue.npcOptions(type)`, resolving the currently offered option numbers from ordinary client definitions; a missing resolver, unavailable definitions or an unoffered option is refused before sending. The bot host provides this resolver from its verified client definitions.

By default, the action resolves as `completed` with reason `dialogue-opened` when a new chat page opens. Alternatively, pass `{ until: 'main-interface-changed' }` to wait for a known main interface to open or change; the resulting reason is `main-interface-changed`. This is an observed interface change, not proof that a trade, bank action or other gameplay task succeeded. Other completion criteria, including combat, remain unsupported. A sent request with no qualifying observation is `unknown`, remains gated, and must not be replayed automatically. The server may walk the character to the NPC, which can take many seconds, so the deadline comes from the script's signal.

## `continueDialogue(signal, expected?)`

Presses the open page's single continue button, once per page. Optionally pass `{ page, interfaceId, speaker: 'none', choices: null }` from a matching observation; the host refuses without sending if the page, interface, speaker kind or choice state has changed. The expectation may also include `messageAfter` to refuse a newly observed death or incomplete game-message history before sending. For a message-guarded sent action, a death or loss of message evidence observed before completion yields an unknown, recovery-gated outcome. These guards validate observed fields, not the meaning or origin of the page. Completes as `dialogue-advanced` when a different page opens, or `dialogue-closed` when the chat closes.

## `chooseDialogue(number, signal, expected?)`

Presses option `number` (from 1) on the open page, once per page. Refused unless every option has text. Optionally pass `{ page, text, messageAfter? }` from the observed dialogue choice; `messageAfter`, if supplied, also guards against a newer death or incomplete game-message history. The host refuses without sending if the current page counter or choice text differs. This protects a queued action from selecting a different visible choice, but does not prove the server performed it. Completes the same way as `continueDialogue`.

## Outcomes

Each call resolves to `{ status, reason, requestSent, page }`. `status` is `completed` only when the expected page change was observed; otherwise `unknown`. `requestSent` says whether a packet may have reached the server. `page` is the dialogue page open when the call returned. Refusals that send nothing (`requestSent: false`): `cancelled`, `action-in-progress`, `action-unresolved`, `movement-unresolved`, `dialogue-unavailable`, `npcs-unavailable`, `npc-unavailable`, `npc-options-unavailable`, `option-unavailable`, `policy-unavailable`, `main-unavailable`, `continue-unavailable`, `continue-changed`, `choice-unavailable`, `choice-changed`, `choice-already-sent`. After a send, `unknown` reasons are `no-response-observed` (deadline or cancellation), `human-input-observed`, `session-lost` and `send-failed`.

One request runs at a time. A completed result is an ordering of events, not proof that the click caused it.
