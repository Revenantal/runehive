# Viewer-side client spike

[Experiment index](README.md) · [Character Monitor](37-character-monitor.md) · [Monitor revision plan](../../plans/headless-monitor-revision.md)

## Question and scope

Can the stock graphical client run in a viewer's own browser against the monitor's replay of the session's server packets, instead of a host-side Chromium that the monitor screenshots? And can the host decode that viewer's outgoing packets? This is the spike behind item 6A of the [monitor revision plan](../../plans/headless-monitor-revision.md).

The spike was disposable and git-ignored (`.runehive/spike/`). It reused the existing formal bot, mirror, verified and patched client bundle and asset proxy, replaced only the host Chromium with a plain HTTP page, and served it on a second loopback port. A headless Chromium on the bot host stood in for the viewer's browser. The owner has **not** yet tried it in their own browser.

**Nothing from a viewer was forwarded to the game.** The host decoded and counted the viewer's outgoing packets and discarded them. The `test` character stayed idle in the main world with the bot's own keepalive only. No server was started and no server configuration changed.

## Results

| Question | Result |
|---|---|
| Does the client log into the replay and render the live game in a normal page? | Yes. The page reached `connected` and showed the live scene, inventory and chat at 765×503. The viewer saw the same scene as the bot |
| Camera and tabs | Arrow keys rotated the camera, and clicking the stats icon showed the stats tab, both locally. The tab click produced only a mouse-click telemetry packet, so tab selection has no server packet at all |
| Several viewers at once | Yes. Two to four independent viewers attached at the same time, each with its own replay and stream. A late viewer received the whole replay from login |
| Can the host decode the viewer's cipher? | Yes. The patched client's outgoing cipher is the zero-seed ISAAC. Every opcode in every run decoded to a valid client packet, including the variable-length `MOVE_GAMECLICK` after a click in the game view |
| What does a viewer send on its own? | `NO_TIMEOUT` (about every 5 s), `MAP_BUILD_COMPLETE` once on joining, `CLOSE_MODAL` from the last-login window, `ANTICHEAT_CYCLELOGIC1/4/7`, `EVENT_CAMERA_POSITION` and `EVENT_MOUSE_CLICK` |
| Replay size | 696 frames and 6.5 KB after about two minutes of an idle session, roughly 30 to 60 bytes per second. The 8 MiB cap is far away when idle. A busy session was not measured |
| Asset bytes through the monitor | About 1.4 MB per viewer: 703 KB patched client, about 718 KB of cache archives and 11 KB worker. Models, animations and maps are not included, see below |
| Host cost | The monitored bot process used about 0.6% of a core with no Chromium, against roughly half a core per character plus a browser tree before. Each viewer's own browser pays for the rendering |

## Finding: the on-demand worker needs the game's web port

The client downloads models, animations and maps through a worker that opens a **WebSocket** to a configured host. When the spike pointed that host at the monitor, which cannot serve that WebSocket, the client stopped at "Requesting animations". Pointing it at the game server's web port (`devserver.local:8888`, reachable from this host) completed the load.

So a viewer's browser must reach the game's web port directly, or the monitor must proxy that WebSocket. Node 24 has no built-in WebSocket server, so a proxy needs either a hand-written upgrade handler or a dependency that needs the owner's approval. The spike used a setting for the game address as the viewer's browser sees it. The owner chose the proxy with a dependency, see the plan. The owner's browser reaches the monitor through a tunnel and the game address it uses for ordinary play is not known here.

## Other observations

- In a non-secure context (plain HTTP to a non-loopback name) `crypto.randomUUID` is unavailable, so the page needs a fallback for its viewer id.
- The client logs `L is not a function` from its MIDI WebAssembly loader because `tinymidipcm.wasm` is not served. Login and rendering continued. It was not compared with the old renderer. Serving the file or ignoring audio would remove it.
- The last-login window opened in every viewer. Its `LAST_LOGIN_INFO` packet is opcode 91. The mirror consumes its viewer cipher only when it encodes a frame, so skipping that packet before encoding should keep the stream in sync. This was read in the code, not run.
- Each viewer decodes the full world in its own tab. A headless viewer used about half a core of software rendering, so very large monitors need a capable machine.

## Not verified

- Forwarding a viewer's packets through the session. It needs the session's writer and a separate approval for each live action.
- A real, non-headless browser on the owner's machine, and real GPU rendering cost.
- Dropping `LAST_LOGIN_INFO`, and the replay size of a busy session.
- On-demand download volume. It runs inside a worker and was not measured.

## Reproduction

Start the bot with the spike as the attachment (not retained in the repository), open the page on the second port in a browser that can reach the game web port, and watch the stats endpoint for decoded viewer packets. No credentials are part of the page: the viewer logs into the mirror with a synthetic name.
