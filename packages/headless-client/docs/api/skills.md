# `session.player.skills()`

[API index](README.md)

`skills(): { status, skills }` synchronously returns a copy of every skill the server has reported, as `{ skill, level, experience }` ordered by skill id. `level` is the level the server reported, not one computed from experience.

- `status: 'known'`: at least one skill was reported in the current session. A skill not yet reported is absent from the list, not zero.
- `status: 'unknown'`: nothing has been reported, or a malformed update made the evidence unusable. The list is empty.
- `status: 'stale'`: the connection was lost or failed; the list is the last observed values.

`skill` is the server's numeric id; names are not part of this view yet ([decision 0017](../../../../docs/decisions/0017-scripts-see-client-perception.md)). This sends no packets and does not wait.
