# `session.sendHumanInput(packets, signal)`

[API index](README.md)

`sendHumanInput(packets: readonly HumanInputPacket[], signal: AbortSignal): Promise<{ status: 'sent' | 'refused' }>` is a **host-only** method for forwarding a person's input, such as from the Character Monitor's viewers ([decision 0014](../../../../docs/decisions/0014-viewer-side-client-and-shared-control.md)). A `HumanInputPacket` is `{ opcode, payload }`: a decoded client packet without its opcode cipher. It is never part of the script-safe player view.

Every packet must be on the intent allow-list (walking, location, NPC, object, player and held-item options, backpack and interface buttons, dialogue, public chat, closing a window) and pass a structural check; any other packet, an empty list or a malformed packet is `refused` and nothing is written. Accepted packets are framed with the session's own opcode cipher and written in one synchronous step, so they cannot interleave with the bot's own writes, including its keepalive. The call rejects if the session is closed, logging out, aborted, or the write fails; a failed write closes the session.

**Evidence integrity.** Before writing, a pending bot walk becomes `unknown` with reason `human-input-observed`, and an active interaction does too. Effects of a person's input therefore cannot confirm the bot's action. Whether the server did anything with the packets is not reported.
