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
    await dialogue.select('15 Arrow Shafts');
    await wait.until(() => inventory.count('Logs') < before);
    return { status: 'success', message: 'A log was consumed.' };
  });
}
```

This example illustrates syntax, not a complete product-verification workflow: a caller that needs to verify a product must also inspect its observed inventory gain. The bundled `skilling/makeArrowshafts.mjs` does both.

## Helpers

- `inventory.items()`, `find(name, options?)`, `require(name, label?, options?)`, and `count(name, options?)` operate on the latest known backpack. A string `name` matches exactly, ignoring case. Pass `{ contains: true }` to search within names instead, for example `count('arrow', { contains: true })`. Regular expressions remain supported when needed. Unknown/stale backpack state or missing item names stops the helper; it is never treated as an empty inventory. `full()` means 28 occupied observed backpack slots, not proof that no stackable item can be added.
- `inventory.useOn(source, target, label?, guard?)` uses two observed items and requires a completed **observation outcome**. It does not prove a recipe or product; slot revalidation remains host-owned. An optional `{ messageAfter }` guard is revalidated by the host before dispatch. Unknown or refused outcomes stop the helper without replay.
- `dialogue.select(name, options?)` requires exactly one matching, fully observed choice and revalidates its page and text at the host. Strings match exactly, ignoring case; `{ contains: true }` opts into substring search. It waits for an explicitly incomplete choice list, but not for an arbitrary missing dialogue. It does not infer the choice's game result.
- `world.interact(name, option, policy?, label?, preflight?)` looks only at currently observed locations and options. It waits for an observed target when none is available; absence is not a confirmed blocker. It skips an unsent `no-route-in-scene` target until the observed scene changes. Any sent or otherwise uncertain action stops instead of retrying. The optional `{ until: 'location-changed' }` waits for that observation, not an arbitrary chopping timer. A synchronous `preflight` callback, when supplied, runs during each search iteration and immediately before requesting an observed target; it can halt on newly observed danger or missing tools. With a preflight, the helper disables the active host's automatic approach-and-retry, because that approach could otherwise outlive the check; unreachable candidates remain unsent. A preflight may return a declarative `{ messageAfter, item? }` interaction guard; the host revalidates it just before dispatch, including for sealed samples. Preflight does not monitor an action already in flight or establish that future observations cannot change.
- `running.enableAt(threshold)` takes a whole percentage from 1 to 100. If the server-reported setting and energy are known, running is off and displayed energy is at or above the threshold, it calls `setRunMode('run')`; it never turns running off, since the server switches to walking at depletion. It returns `{ status: 'skipped', reason }` when state is unknown, already running, below the threshold, or the request was refused before sending, and halts if a sent request was not confirmed. Call it between actions, not in the middle of one.
- `wait.settle()` handles any routine level-up page, then halts on any other continuable dialogue.
- `wait.for(predicate, { tries?, onWait? })` polls up to `tries` times and returns whether the predicate became true; it never waits forever.
- `wait.until(predicate, onWait?)` polls observations until the predicate is true or the script is cancelled. It does not infer failure or idle from elapsed time. `onWait`, if supplied, is awaited on each unsuccessful observation.
- `check(outcome, label)` stops if a low-level outcome is not `completed`; `halt(message)` explicitly stops. `run(work)` converts these deliberate helper stops to a bounded warning result. Unexpected exceptions remain failures. Callers must still decide what observations demonstrate their particular goal.

## Level-ups are handled for you

Every helper action and wait first runs one shared interruption check, so a script never needs level-up code.

- **Recognized and continued:** the pinned revision's level-up page for any skill (19 pages, client interface data), and the plain object or message box that unlocks something directly after it. Each continue is revalidated by the host (same page, interface, no speaker, no choices) and guarded against a newly observed death or lost message history.
- **Timing:** a level-up page opens about a tick after its level change, so after a change from `player.levelChanges()` the check waits briefly (about a second and a half) for the page and for any unlock pages that follow, up to six pages in a row.
- **Everything else halts for review:** any other continuable dialogue stops the script with `Possible interruption needs review; no dialogue was dismissed.` A level change alone does not authorize a generic unlock-style box: the helper must itself have continued a recognized level-up page in the same chain. If the host composite continued that page but leaves a generic box open for the helper, the helper stops for review rather than assuming the box is related. Without message evidence a level-up page is never continued.
- **Not covered:** a level-up that opens while one action is still waiting for its result. A script cannot run helper code during that wait, so the host handles that single case for woodcutting through the `continueLevelUp: 'woodcutting'` interaction policy (see `interact`). The check never replays an action.

`wait.settle()` runs the check on its own, and `wait.for(predicate, { tries = 20, onWait })` polls a bounded number of times with the check between polls, returning whether the condition became true. Use it instead of hand-written polling loops.

The wall mirrors observations periodically, so a sealed script sees copied snapshots that may lag the host. Host-side revalidation remains authoritative. Helper cancellation stops waiting and does not prove an already sent game action was cancelled.
