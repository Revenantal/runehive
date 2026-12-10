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

## `player.levelChanges(after = 0)`

Returns `{ status, events, missed }`, a bounded session-local log of observed **base-level** changes. Each event has `{ seq, skill, name, before, after, experience }`, where `before` and `after` are client-derived base levels and `experience` is the new observed experience. A first report establishes a baseline, not an event; current-level boosts and drains do not create events. A jump across multiple levels produces one observed change rather than inventing intermediate reports. `seq` starts at 1 per session. Pass the last seen sequence to read later events; `missed` means older events were discarded. The result may be stale after disconnect, and a sealed script sees a periodically refreshed snapshot rather than synchronous host state. The log records observations, not their cause.

An event script can declare `{ kind: 'skill-level-change' }`. Its event contains the same observed fields and a skill-id key. The runner baselines existing events, queues later changes while an action holds the gate, and reports evidence loss or queue suppression rather than claiming complete delivery. Normal handlers wait for the active action; this trigger alone does not interrupt it.
