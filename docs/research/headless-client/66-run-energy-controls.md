# 66 · Run energy and controls: source research

This is static research against the pinned LostCity checkout, not a live test. No character was connected and no action was sent. IDs below are revision-specific and must be verified against the client's loaded assets before they are used for an action.

- `UPDATE_RUNENERGY` (83) reports one unsigned whole-percent byte. The server floors its internal 0–10,000 energy divided by 100, so displayed 0 does not prove exact energy is zero.
- In this checkout, transmitted `option_run` is varp 173: 0 is walk, 1 is run. The controls interface is 147 and the walk/run select buttons are 152/153. These are not portable identifiers. The server sends the authoritative setting on login and changes; the client can locally predict button selections. `VARP_SYNC` restores cached server values and is not evidence that run is off.
- Running steps drain energy. The server turns run off at actual zero and transmits the varp. It refuses enabling below one displayed percent. The separate control-key movement modifier is a temporary per-walk request, not the persistent setting; ordinary headless walks currently send no modifier.
- Selecting either controls button executes server logic that can close interfaces and clear pending actions. It is therefore unsafe to toggle during a healthy chop or another ongoing action. The server also checks that the component belongs to a currently available interface; determining that it is actually clickable in the graphical client's current local tab and layout remains unresolved.
- `player.runEnergy()` now exposes only the last reported displayed percentage, with unknown and stale states. It does not report mode or send anything. No run-mode control or automatic policy is implemented yet.

The requested policy should enable only at or above a chosen threshold and leave run enabled until the server disables it at true depletion. It must not interpret a displayed 0 as confirmation of disabling, automatically toggle during another action, send a button based solely on the IDs above, or blindly retry a request whose outcome is uncertain. The existing interrupted-walk recovery marker remains untouched.

Source references: `lostcity/webclient/src/client/Client.ts` packet parsing and select-button handling; `lostcity/content/scripts/interface_controls/` and `lostcity/content/pack/{interface,varp}.pack`; `lostcity/engine/src/engine/entity/Player.ts`, `script/handlers/PlayerOps.ts`, and `network/game/client/handler/IfButtonHandler.ts`. These paths are local reference material, not runtime dependencies.
