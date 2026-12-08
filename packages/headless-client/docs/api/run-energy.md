# `player.runEnergy()`

[API index](README.md)

Returns the most recent whole-percent energy value reported by the ordinary game protocol: `{ status, percent }`. The view starts `unknown` with `percent: null` and becomes `known` on a valid update. Malformed energy data or a failure in the shared evidence decoder makes it `unknown` for the rest of the session, even if another valid energy update arrives; a new session starts fresh. On disconnect it becomes `stale` (retaining the last valid percentage only if the decoder had not been invalidated). It is read-only, available to trusted scripts and fixed sealed samples, and never sends an action.

```js
const energy = player.runEnergy();
if (energy.status === 'known') {
  console.log(`Run energy: ${energy.percent}%`);
}
```

The display is quantized: 0% does not by itself prove exact energy has reached zero, that the server disabled running, or that the player is idle. This view does not yet report or change run mode. A subsequent update can make the reported percentage obsolete, even while the session is connected. This observation and the eventual toggle must not be used to interrupt a healthy in-flight activity.
