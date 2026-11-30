# Implemented API

[Package overview](../../README.md)

## Host-owned session

- [`createHostTransport(socket)`](create-host-transport.md) — adapt a Node duplex stream.
- [`openHostSession(transport, inputs, signal)`](open-host-session.md) — attempt one ordinary-player login.
- [`session.keepAlive(signal)`](keep-alive.md) — send one keepalive; host schedules it.
- [`session.requestLogout(signal)`](request-logout.md) — request logout and observe whether the connection closes.
- [`session.close()`](close.md) — close the local transport without claiming logout.

## Script-safe read-only view

- [`session.player.position()`](position.md) — read the most recent supported position observation.

No movement or asset-loading API is public yet. This is not a sandbox: passing the read-only view does not isolate arbitrary code from its execution environment.
