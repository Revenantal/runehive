# `player.devGive(item, count, signal?)`

[API index](README.md)

This host-added helper is available only when debug grants are explicitly enabled. It requests one grant to the current ordinary character through a separate staff account; scripts never receive staff credentials. `item` is a lowercase internal item name of 1–80 letters, digits or underscores; `count` is a positive signed 32-bit integer. Invalid or unavailable requests reject. Grants mark the run as unclean evidence and are not for agents.

A `submitted` result only means the command write was submitted; `unknown` includes an uncertain or cancelled request, sometimes with a `stage`. Neither establishes a server effect. Both leave the durable recovery barrier in place. An `observed` result includes the numeric `item` and means an expected fresh backpack change was observed and durably settled; it is not proof that the grant caused the change. This requires an operator-verified item mapping, an unchanged known baseline, and a matching fresh inventory packet. Without these, or if durable settlement fails, the barrier remains and later actions are blocked pending recovery.

Cancellation before the host observes matching evidence prevents settlement. Once matching evidence is observed and settlement starts, later cancellation does not discard that evidence: the call waits for settlement and returns `observed` if it succeeds. If settlement fails, it does not claim observation and the barrier remains. Cancellation cannot undo a sent command. No grant is retried automatically.
