# `session.player.skills()`

[API index](README.md)

`skills(): { status, skills }` synchronously returns a copy of every skill the server has reported, as `{ skill, name, currentLevel, baseLevel, experience }` ordered by skill id.

- `currentLevel` is the level the server reported. It can be boosted or drained.
- `baseLevel` is derived from `experience` with the ordinary client's own level table.
- `name` is the client's own label for the id (for example `woodcutting`), or `null` for an id the client does not use.

- `status: 'known'`: at least one skill was reported in the current session. A skill not yet reported is absent from the list, not zero.
- `status: 'unknown'`: nothing has been reported, or a malformed update made the evidence unusable. The list is empty.
- `status: 'stale'`: the connection was lost or failed; the list is the last observed values.

`skill` is the server's numeric id. Skill names and the level table are the client's own interface data ([decision 0017](../../../../docs/decisions/0017-scripts-see-client-perception.md)). This sends no packets and does not wait.
