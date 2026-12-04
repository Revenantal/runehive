# Greedy Looter approach observation

**Date:** 2026-12-04. **Character:** `adrian`, ordinary player; dev/debug/grants enabled, no grant sent. Remote world revision was not independently established.

After the owner acknowledged an interrupted walk without resolving its outcome, Adrian started at (3226, 3214, 0). Greedy Looter ran for approximately 75 seconds. The monitor recorded two attempts on a Knife at (3224, 3202, 0), both `unknown/no-route-in-scene` with `requestSent: false`; no movement was recorded. No Pot pickup or inventory gain was observed. The bot was stopped and logout was reported closed.

This observation does not establish whether the previously observed Pot was present or reachable. The interaction wrapper could retry after a journey stopped with `no-route-in-observed-scene`, even if an earlier walk had been interrupted; the subsequent safety change stops instead of hiding that uncertainty. The reason the Knife approach produced no movement remains to be investigated.

## Kitchen waypoint follow-up

A static assumed-refresh diagnostic from (3226, 3214) to the Knife reproduced `no route in the assumed-refreshed scene`; this is not evidence of live collision. A caller-supplied waypoint to the previously observed kitchen vicinity (3219, 3210) then completed after one interrupted walk and one observed arrival. Greedy Looter selected a Jug at (3212, 3212), initially refused unsent as `no-route-in-scene`. Its navigation approached and opened an observed Large door at (3217, 3218), with a target-change outcome; subsequent walks reached (3213, 3212) after interruptions. No Jug or Pot inventory gain was recorded before the bounded run stopped, and the reason the approach did not complete remains unverified. Logout was reported closed. Dev/debug/grants were enabled but no grant was sent.

In a fresh session at (3213, 3212), the looter again selected the Jug. Its interaction was refused unsent as `no-route-in-scene`; no movement or inventory gain was recorded during a 40-second observation. The bot stopped with a closed logout. This does not establish a confirmed blocker or whether the Pot was present.
