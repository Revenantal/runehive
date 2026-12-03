# Event-script chat trigger, live

[Experiment index](README.md) · [Decision 0021](../../decisions/0021-event-scripts.md)

**Date:** 2026-12-03. **Revision:** LostCity Revision 274 on the existing remote server. **Setup:** the two disposable accounts `test` and `adrian`, started through the bot service with the monitor running, default (worker) execution, no dev grants.

## Observations

1. Both bots logged in. `adrian` equipped `chat/reply-when-named.mjs` through the monitor route.
2. `test` ran the sample `chat/call-out.mjs`, which writes one public line naming `adrian`.
3. `adrian` observed the line from `Test`, the event script fired once, and `adrian` wrote `Hi there, did you call?`. `test` observed that reply as public chat from `Adrian`.
4. Both bots were stopped; both logouts were confirmed `closed`, and each recovery marker was archived automatically because only settled chat writes were tracked.

## Not shown

Arbitration against an in-flight active action, emergency preemption, the inventory trigger, and sealed execution were not exercised live. Before the run, both accounts' earlier markers were acknowledged by the owner; that acknowledgment does not establish what happened in those earlier runs.
