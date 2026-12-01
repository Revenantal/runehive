# Viewer control live test

[Experiment index](README.md) · [Viewer-side client spike](40-viewer-side-client-spike.md) · [Decision 0014](../../decisions/0014-viewer-side-client-and-shared-control.md)

## Question and scope

Do a viewer's real graphical-client packets, decoded and re-encoded by the monitor host, reach the game through the bot's own session and get accepted by the server? This is the first live forwarding of viewer input. The owner approved one bounded test on the disposable `test` account, with an idle bot (`--idle`, no movement requests), on the existing shared server. No server was started or reconfigured.

## What was built

A `/control` WebSocket per viewer, per-viewer zero-seed cipher decoding, an intent allow-list with structural checks, a 20-packets-a-second limit, a same-origin check, and one synchronous write through the session's own cipher ([decision 0014](../../decisions/0014-viewer-side-client-and-shared-control.md)). A viewer forwards nothing until its client has consumed the whole replay. Automated tests use synthetic sockets and no game.

## Result

- **Live forwarding worked.** Two kinds of real viewer input were decoded in lockstep and accepted by the server. The owner's browser tab sent four `OPHELD5` packets (a backpack item option), which the monitor reported as forwarded. A headless browser viewer, driven by me, sent one click that produced `MOVE_OPCLICK` and `OPLOC1`, and the game replied "You search the crate but find nothing."
- **A mistake in the test.** I intended a plain walk click one tile away. I picked a point by eye on the screenshot and did not check the hover text, so the click landed on a crate and became a "Search" interaction. It was harmless here. A future first action should be chosen from the displayed hover text, or sent by a person.
- **Not tested live:** a pending bot walk or interaction becoming `unknown` with `human-input-observed`. That is covered only by unit tests; the bot was idle. Concurrent writes from the bot and a viewer were not exercised either, only argued from the synchronous framing and write.
- **The character was inside a random event.** It stood at an unusual position and its backpack had filled with replicating cubes ("the cube has replicated"). This was not caused by the test; it was already so when the test began, and it matches the owner's wish to turn random events off. No server configuration was changed.

## Limits

One real session, one owner tab, one scripted viewer, one click. This shows the path works, not that it is robust under several simultaneous controllers.
