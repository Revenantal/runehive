# Devserver and sandbox connectivity

In the observed development environment, the coding workspace and devserver have separate loopback interfaces. The existing LostCity server is on devserver; check `npm run runehive -- status` and never start a second server. From the workspace, `devserver.local` reached the server's game port 43594 and web/cache port 8888, while `127.0.0.1` reached neither. The `host.microsandbox.internal` gateway reached the game port but not the cache port. These addresses and routes are environment-specific and may change.

For a bot started from the workspace, set `RUNEHIVE_EXPERIMENT_HOST=devserver.local`. Keep credentials separate and out of files, logs, and memory. The ignored `.runehive/local-notes.md` contains the corresponding local run note.

The monitor binds to workspace loopback by default, whereas VS Code forwards ports on devserver. The owner confirmed that a reverse SSH tunnel from workspace loopback port 4310 to devserver loopback port 4310 made the monitor page visible through VS Code. Use only an owner-approved tunnel-only SSH identity and verify the host key and loopback binding; never commit keys or publish the unauthenticated monitor. The tunnel and its temporary identity are session-dependent, not permanent infrastructure.

The owner views the Character Monitor via port 4310 and asks that it be restarted at the end of each implementation slice so changes are visible. Check the existing bot and tunnel first; stop the old bot cleanly before replacing it, preserve the single-server rule, and verify the served page and session afterward.

On the first sandbox-hosted attempt, the bot session was active and its position known, but the graphical renderer timed out; reaching the monitor page did not by itself verify the game image.
