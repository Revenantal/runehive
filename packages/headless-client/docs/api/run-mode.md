# `player.runMode()`

[API index](README.md)

Returns the server's persistent walk or run setting as last reported by its transmitted option variable: `{ status, mode }`, where `mode` is `'walk'`, `'run'` or `null`. It is `unknown` until a valid update arrives, `unknown` for the rest of the session after an out-of-range or malformed value, and `stale` after disconnect (the last valid mode is retained). It is read-only, available to trusted scripts and fixed sealed samples, and sends nothing.

```js
const energy = player.runEnergy();
const mode = player.runMode();
if (mode.status === 'known' && mode.mode === 'walk' && energy.status === 'known') {
  console.log(`Walking with ${energy.percent}% energy`);
}
```

This is the persistent setting, not evidence the character is currently running: a stationary character may be set to run, and a one-off control-key modifier is a separate per-walk request that this view does not cover. When the server turns running off at depletion it transmits the variable, so the change appears here; a displayed 0% energy alone does not. The variable's identifier is specific to the pinned revision and must be rechecked when the revision changes.
