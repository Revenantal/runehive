# Main interface and backpack actions

[API index](README.md)

`player.mainInterface()` returns `{ status, main }`. When known, `main` is null if no main interface is open; otherwise it has `id`, `revision`, `complete` and copied components with client-relative geometry, type, button type, text and server-reported object ID when available. Hidden components are omitted. Components whose visibility cannot be established are also withheld, and make `complete` false. Coordinates are relative to the interface, not the screen. The client draws the main modal over its separate main overlay and routes main-area menu actions to the modal, so an open overlay alone does not hide its components. The view does not render models or explain what they depict; text and other game data are untrusted.

With the host's `dialogue` grant, `player.pressMainButton({ interfaceId, revision, component }, signal)` accepts only a type-1 button in the exact current known snapshot whose visibility is known. It sends one request. `completed` means the main interface closed or its observed components changed, **not** that the selected answer was correct. A stale or incomplete snapshot, overlapping controls, other button types and client-specific controls are refused without sending.

`player.interactInventory({ slot, item, option }, signal)` requests one numbered backpack item option. The slot and item must still match a known backpack observation, and the host must provide a resolver confirming the client offers that option. The bot launcher adds names and numbered options to observed backpack items after verified client definitions load. The action reports a main-interface change or a change in the targeted slot as observation, not proof of causation.

`player.useInventoryOnInventory(source, target, signal, guard?)` uses one observed backpack item on another. An optional `guard: { messageAfter }` revalidates the game-message cursor against current host evidence immediately before sending: missing history, a future cursor or a later death message refuses the action unsent. After sending, death or lost message evidence before completion yields an unknown, recovery-gated outcome, even if a slot or interface also changed. Each target is `{ slot, item }` from a current known backpack view; both slots are revalidated and must differ. It sends the ordinary client item-on-item request once. It reports `completed` when a main or other open-interface snapshot changes, or either selected inventory slot changes; this is observed change, not proof of a particular product. An unconfirmed sent request remains `unknown` and blocks subsequent actions. The caller must inspect the resulting interface and inventory rather than infer a recipe.

All three actions require a caller-supplied abort signal. A timeout, failed send, disconnect or human interruption yields `unknown`; after a possibly sent action has an unknown outcome, further bot actions and logout remain gated. A fresh session is needed to recover. No action executes arbitrary interface text or determines a puzzle's answer.

For example, a trusted script can inspect the current evidence without choosing an answer:

```js
const view = player.mainInterface();
if (view.status === 'known' && view.main) {
  console.log(view.main.id, view.main.revision, view.main.complete);
  console.log(view.main.components);
}
```

A separately selected button can be requested with `player.pressMainButton({ interfaceId: view.main.id, revision: view.main.revision, component: button.id }, signal)`. For an item option, use `player.interactInventory({ slot: item.slot, item: item.item, option: option.number }, signal)`, where `item` and `option` came from the current known backpack view. In both cases examine the returned outcome; these examples do not make a selection or claim success.
