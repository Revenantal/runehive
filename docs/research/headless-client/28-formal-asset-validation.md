# Formal client asset validation

[Experiment index](README.md) · [First formal slice](../../milestones/headless-client.md#first-formal-slice-one-session-and-a-bounded-walk)

## Goal and criterion

Through normal client cache endpoints on the existing shared server, request the checksum list, config and version-list archives, and the terrain and location files for the previously observed tile's region and its eight neighbors. Success means the in-progress TypeScript asset loader verifies each advertised archive CRC and each map file's version and CRC, decodes all nine regions and referenced location collision definitions, and builds one static level-zero grid without unsupported or malformed data. Failure to load a region or verify an input is failure of this check, not an empty or walkable region.

This is a read-only asset check: it opens no player session and makes no game action. It does not establish dynamic scene freshness, complete live collision coverage or permission to walk. The host supplies transport and a bounded bzip decoder; the retained experiment uses Python's standard library as its host-side decoder, not as a new package dependency. No fetched asset is written to the repository or retained on disk. The loader's checksum comparisons are client-protocol integrity checks, not cryptographic authentication of an untrusted server.

## Result

On 2026-11-29, status reported `remote (held by devserver)`. For the previously observed tile `(3245, 3259)`, the probe verified and decoded nine regions and 525 referenced location definitions, then built a static level-zero grid with 1,463 blocked cells. It used the in-progress TypeScript loader with ordinary web and on-demand cache requests. No account or player session was used. No server or client files were modified.

The static result does not prove that all live objects match those files, that currently inactive neighboring zones are reconciled, or that an actionable route is safe. Remote revision was not independently established. Results are recorded as an asset-format and integrity check only.

Reproduction: after checking one-server status, supply the server host and a freshly observed tile to `tools/headless-experiment/demos/formal-assets-probe.mjs`. The probe needs Node.js 24+ and Python 3; default automated tests require neither a server nor Python.

## Collision dimension bound follow-up: criterion

A subsequent read-only run checks whether the full verified client location configuration can be decoded for collision fields without loading names, descriptions or world scripts. It reports the number of definitions and maximum configured width or length, while retaining the nine-region integrity checks above. Success requires every indexed definition to decode within its record boundary and all widths and lengths to fit the currently supported maximum of 64; missing or unsupported data is not treated as a small footprint. This gives a revision-scoped **static configuration bound**, not proof that unseen live updates are reconciled, that the server matches the client configuration, or that it is safe to walk.

The first read-only attempt stopped on a real definition containing a repeated explicit-active opcode. The formal decoder had rejected that case; inspection of the pinned browser client showed it accepts repeated flags and preserves a previously enabled active flag. After adapting and testing that behavior, a second read-only attempt decoded all 4,671 definitions, with maximum width or length 16, and again verified all nine regions. No player session or game action was involved. The value 16 applies only to the verified configuration from this check; it is not a universal game fact or proof of the remote engine's collision semantics.
