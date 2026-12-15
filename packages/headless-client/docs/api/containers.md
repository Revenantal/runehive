# `player.containers()`, `player.scrollContainer()` and `player.interactContainer()`

[API index](README.md)

Item grids other than the backpack, such as a bank, are read and used only through slots a player could currently click. These capabilities are present only when the host grants `dialogue`. `containers()` and `scrollContainer()` send nothing; `interactContainer()` sends one request.

## `containers()`

Returns `{ status, interfaceId, revision, containers }` for the open **main and side** interfaces (each judged inside its own panel, such as a bank's grid and its backpack grid). Each container has the grid's `component`, its `total` slot count, its numbered `options` (`{ number, label }` from the client's own definition), the occupied clickable `slots` (`{ slot, item, count }`), and `scroll` (`{ offset, limit }` of the enclosing scrollable layer, or `null`).

A slot is listed only when every check passes: its whole 32-pixel rectangle lies inside the interface and every enclosing layer at the current local scroll offsets, no component drawn later overlaps it, no layer in its path is hidden or has an unknown layout or scroll, and the server reported an item in it. A scrolled-away or covered slot is withheld, not reported as empty, and an empty visible slot is simply absent. Declared component sizes are not a bound on everything a client paints, so this is a conservative filter rather than proof that the slot is unobscured. Names are not attached; the item identifier is the server's.

Revision 274's bank grid uses client code 206 for drag arrangement; this grid is admitted under the same clipping and observation checks. Other unrecognized grid client codes remain unavailable. Drag rearrangement is not provided by this API.

The ordinary side-tab backpack is not a side interface; use `inventory()` and `interactInventory()` for it.

## `scrollContainer(component, offset)`

Sets the local scroll offset, in pixels, of the layer around one observed grid, as the graphical client's scrollbar or wheel would. Nothing is sent: the server never learns the scroll position. It returns the clamped offset, or `null` if the component is not an observed grid in a scrollable layer. A server-requested scroll position replaces a local one, and the offset survives closing and reopening the interface, as the client's component field does.

Trusted scripts and the monitor call this synchronously. Sealed scripts must use `await player.scrollContainer(component, offset)`: the IPC call is asynchronous and counts against the wall's action-call quota. Both arguments must be integers from 0 through 65535; malformed requests terminate the sealed run. The host must grant the capability, and rechecks the component against its current container view before calling the host scroll; an absent grid returns `null`. The current view is refreshed before the response, so `player.containers()` after the await reflects the scroll when the view is available. The host may still refuse with `null` if the grid no longer has a scrollable layer.

## `interactContainer({ component, slot, item, option }, signal, guard?)`

An optional `{ messageAfter }` guard refuses the request unsent if current host message evidence is incomplete or includes a newer death. If death or lost message evidence is observed after sending and before completion, the result is unknown and remains gated.

Requests one numbered option on an observed, currently clickable slot and resolves to `{ status, reason, requestSent, view }`. It is refused before sending (`requestSent: false`) for an invalid target, an unobserved or non-clickable slot or a different item (`slot-unavailable`), or an option the grid does not define (`option-unavailable`), and for the same arbitration reasons as other actions. After sending, `completed` means that slot's contents (`slot-changed`) or the main interface (`main-changed`) changed, which is evidence and not proof of the amount or cause; `unknown` leaves the request unresolved and blocks further bot actions. It is never retried automatically.

## `withdrawX(target, count, signal, guard?)`

Uses a currently clickable slot and its observed count-withdraw option (labeled `Withdraw X` by the live Revision 274 client; `Withdraw-X` is also accepted), waits for a fresh server count prompt, sends one positive signed 32-bit count, and waits for the same slot or main-interface change as `interactContainer`. Both packets form one action and one durable recovery marker. Any uncertainty after the first send, including a competing observed human input, missing prompt, cancellation, or failed write, returns `unknown` and requires recovery; it never retries. The optional message guard has the same semantics as `interactContainer`.

The prompt has no target or correlation identifier. Freshness, timing, unchanged observed context and absence of observed competing input are pragmatic evidence, not proof that the prompt belongs to this request. Likewise, a subsequent slot change does not prove the amount or cause. Unobserved competing input or server activity can still make attribution wrong. Check inventory and bank evidence before and after acting.

## Limits to know

- Some grid options cannot complete through this API. A withdrawal that fails (for example a full backpack) may only send a game message and leave the slot unchanged. Such requests end `unknown` with `requestSent: true`, which blocks further bot actions until recovery. Prefer the fixed-amount options, and check backpack space first.
- Local scrolling does not change `revision`, which counts server interface updates.
- A layer the server has repositioned, or whose scroll is unknown, is treated as covering its parent's whole area, which hides the slots it overlaps.
