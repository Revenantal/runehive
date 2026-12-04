# Greedy Looter approach observation

**Date:** 2026-12-04. **Character:** `adrian`, ordinary player; dev/debug/grants enabled, no grant sent. Remote world revision was not independently established.

After the owner acknowledged an interrupted walk without resolving its outcome, Adrian started at (3226, 3214, 0). Greedy Looter ran for approximately 75 seconds. The monitor recorded two attempts on a Knife at (3224, 3202, 0), both `unknown/no-route-in-scene` with `requestSent: false`; no movement was recorded. No Pot pickup or inventory gain was observed. The bot was stopped and logout was reported closed.

This observation does not establish whether the previously observed Pot was present or reachable. The interaction wrapper could retry after a journey stopped with `no-route-in-observed-scene`, even if an earlier walk had been interrupted; the subsequent safety change stops instead of hiding that uncertainty. The reason the Knife approach produced no movement remains to be investigated. This was not a live verification of the safety change.
