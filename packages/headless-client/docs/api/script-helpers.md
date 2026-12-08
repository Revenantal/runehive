# Readable script helpers

[API index](README.md)

Trusted active and event scripts, and the experimental opt-in sealed samples, receive `player.helpers`. These optional helpers use the same observed player view, action arbitration and host-owned safety checks as the underlying methods. All lower-level methods remain available. Generated scripts are not yet enabled.

```js
export async function run(player, signal) {
  const { inventory, dialogue, wait, run: safely } = player.helpers;
  return safely(async () => {
    const knife = inventory.require('Knife');
    const logs = inventory.find('Logs');
    if (!logs) return { status: 'warning', message: 'No logs observed.' };

    const before = inventory.count('Logs');
    await inventory.useOn(knife, logs);
    await dialogue.select(/arrow shafts/i);
    await wait.until(() => inventory.count('Logs') < before);
    return { status: 'success', message: 'A log was consumed.' };
  });
}
```

This example illustrates syntax, not a complete product-verification workflow: a caller that needs to verify a product must also inspect its observed inventory gain. The bundled `skilling/makeArrowshafts.mjs` does both.

## Helpers

- `inventory.items()`, `find(name)`, `require(name, label?)`, and `count(name)` operate on the latest known backpack. `name` is an exact case-insensitive string or a regular expression. Unknown/stale backpack state or missing item names stops the helper; it is never treated as an empty inventory. `full()` means 28 occupied observed backpack slots, not proof that no stackable item can be added.
- `inventory.useOn(source, target, label?)` uses two observed items and requires a completed **observation outcome**. It does not prove a recipe or product; slot revalidation remains host-owned. Unknown or refused outcomes stop the helper without replay.
- `dialogue.select(name)` requires exactly one matching, fully observed choice and revalidates its page and text at the host. It waits for an explicitly incomplete choice list, but not for an arbitrary missing dialogue. It does not infer the choice's game result.
- `dialogue.continueAfterMessage(pattern, label?)` returns an async function that tracks the ordered game-message cursor and continues a currently observed continue page only after a matching message. A lost message history stops the helper. Patterns and text are untrusted observations, not authority to execute game text.
- `world.interact(name, option, policy?, label?)` looks only at currently observed locations and options. It waits for an observed target when none is available; absence is not a confirmed blocker. It skips an unsent `no-route-in-scene` target until the observed scene changes. Any sent or otherwise uncertain action stops instead of retrying. The optional `{ until: 'location-changed' }` waits for that observation, not an arbitrary chopping timer.
- `wait.until(predicate, onWait?)` polls observations until the predicate is true or the script is cancelled. It does not infer failure or idle from elapsed time. `onWait`, if supplied, is awaited on each unsuccessful observation.
- `check(outcome, label)` stops if a low-level outcome is not `completed`; `halt(message)` explicitly stops. `run(work)` converts these deliberate helper stops to a bounded warning result. Unexpected exceptions remain failures. Callers must still decide what observations demonstrate their particular goal.

The wall mirrors observations periodically, so a sealed script sees copied snapshots that may lag the host. Host-side revalidation remains authoritative. Helper cancellation stops waiting and does not prove an already sent game action was cancelled.
