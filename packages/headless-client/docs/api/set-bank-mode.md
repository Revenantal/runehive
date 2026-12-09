# `player.setBankMode(mode, signal)`

[API index](README.md) · [Bank containers](containers.md)

With the recognized bank open, request `mode` as `'note'` or `'item'`. The action sends the ordinary bank interface button and waits for a later server report of the requested setting. An observation is evidence, not proof that this particular request caused it. The host must grant `dialogue`.

```js
const result = await player.setBankMode('note', signal);
if (result.status !== 'completed') return;
// Withdraw from an observed bank slot with player.interactContainer().
// Check the observed inventory item and quantity; the setting does not guarantee a note.
```

The action refuses without sending if the compatible bank or server-reported setting is unavailable, or another action or movement is unresolved. If a request was sent but no confirming report arrives, it returns `unknown` and retains the action barrier; do not retry automatically. Select `'item'` when finished to restore item withdrawals. Item definitions and bank rules determine whether a particular item can be withdrawn as a note.
