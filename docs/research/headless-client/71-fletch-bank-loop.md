# 71 · Fletch and bank loop, development observations

## Scope

On 2026-12-09, an ordinary-player session near the Draynor bank exercised the trusted `skilling/fletch-and-bank.mjs` sample against the existing world. A development account granted a knife, bronze axe and 1,000 arrow shafts for the test. This is **debug-assisted evidence**, not clean progression evidence. The sample defaults to banking at 1,000 observed shafts and keeps tools and other items.

## Observations

- An existing rune-sword note initially had no headless inventory label. The script refused to act rather than ignore an unlabelled backpack item. The pinned graphical client gives a certificate its linked item's name; the label resolver now follows that link for observed item IDs, bounded against malformed cycles.
- The script opened the observed booth, deposited the single 1,000-shaft backpack stack through side component 2006, and observed it disappear from the backpack. The deposit outcome reported a slot change. Other items were not targeted.
- A subsequent ordinary tree interaction was sent without a separate modal-close request. The bank interfaces closed; a tree change, log gain and woodcutting experience were observed. This is evidence for this transition, not a general modal-close acknowledgment.
- The first fletching attempts stopped before selecting an option because the populated choice page arrived after the interface change. The sample now waits for the matching populated option, including the client's literal escaped line breaks, and passes the observed page and exact text for revalidation. A later run observed three fletching batches and backpack shafts increasing to 45, with normal tree interactions between batches.
- The operator then attempted to stop at an apparent gap. A further tree request had actually been sent; cancellation returned `unknown/deadline-or-cancellation` and logout was unknown. A fresh read-only recovery observed position `(3085, 3244, 0)` and itself logged out closed. After reviewing the possible tree-action side effects, the operator acknowledged and archived the uncertainty. The earlier action and logout outcomes remain unknown; no action was blindly replayed. A fresh inventory comparison was not captured.

## Subsequent death and unintended continuation

On 2026-12-10, after an observed return to Draynor and debug grants replacing the lost knife and bronze axe, the script gathered and fletched up to 135 observed shafts. It then received the death message and respawned near Lumbridge. The knife, axe and 135 shafts were observed leaving the backpack; their destination was not observed. The script had entered a wait for a tree before death, and after respawn it incorrectly selected a different observed tree and sent a request without rechecking its tools. The server reported that the character did not have a usable axe. The operator stopped the script; the sent request and logout remain unknown and recovery-gated. No automatic replay was attempted.

A subsequent bounded read-only recovery observed the character at `(3217, 3230, 0)` and logged out closed. The operator reviewed the server's no-axe message and acknowledged the old marker under the development recovery authorization; that archives uncertainty and does not establish the earlier action or logout outcome.

The draft checks fresh game-message evidence and the axe while searching for a tree. It disables automatic approach-and-retry for guarded requests and has the host revalidate the message cursor and observed axe slot immediately before dispatch. Item-on-item, dialogue and container actions also carry host-side message guards. A guarded sent action that observes death or loses message evidence remains unknown and gated even if other completion evidence appears. Synthetic tests, including a sealed stale-snapshot probe, cover these cases; they do not establish that every death or interruption can be detected. The active level-up-during-tree coordination issue remains unresolved.

Pinned upstream source inspection supports, but does not live-prove, a composite approach. Woodcutting awards XP before adding the log and normally re-arms with `p_oploc(3)`; `addXp` queues the `ADVANCESTAT` script. The level-up chat page calls `p_pausebutton`, and its open modal prevents interaction processing without itself explicitly clearing the pending target. The client's `RESUME_PAUSEBUTTON` packet resumes the paused script; unlike a fresh tree operation, its server handler does not call `stopAction`. The payload does not identify the page, making fresh host-side page revalidation essential. Unlock levels can open further dialogue. This source trace does not guarantee the same tree remains valid or chopping resumes; live packet timing and the durable composite recovery path require separate verification.

An opt-in host-owned composite is now implemented (`continueLevelUp: 'woodcutting'`) alongside a `levelChanges` observation and a `skill-level-change` event trigger, so the agent still learns of every level change. The composite keeps one durable `location-level-up` marker and never resends the tree request. The continuation reuses `encodeContinue`, which sends `RESUME_PAUSEBUTTON`, the packet the server's pause handler resumes from. That the paused level-up resumes and the tree interaction then continues is still an assumption from source reading and needs a live observation of a real level-up during chopping. An independent review was attempted but unavailable (usage limit), so this slice has had only self-review and deterministic tests.

## Limits

The successful 1,000-shaft deposit used granted shafts. Fletching and banking were observed in separate portions of the development test, not as a complete unattended 1,000-shaft gathering, banking and repeat cycle. In particular, successful return to a booth after a full naturally gathered batch remains unverified. A lack of scene candidates or an interaction with no completion evidence can wait indefinitely; silence does not prove that chopping is idle. Script cancellation is not a safe action-boundary protocol, as the interrupted request demonstrates. Generated scripts remain disabled.

## Live run, 2026-12-10 (debug-assisted, not clean evidence)

Tools were debug-granted. Adrian reached trees east of the Lumbridge castle via the owner's marks and ran the real loop with no further help. Observed:

- Three full chop, fletch and choose-shafts batches, taking the stack from 30 to 45 shafts, with no replayed request.
- A genuine Woodcutting level-up to 10 (XP 1150 to 1175 on a log). The level-up page (interface 4272, `canContinue: true`) opened about one tick after the tree request had already completed and while the next knife-on-logs request was in flight. The composite tree continuation therefore **was not exercised**; this ordering is the loop's ordinary level-up continuation, and it did not press the page.
- The knife-on-logs request reported `interface-changed`, then the fletching menu (interface 8880) appeared with `choices: incomplete`. The script waited ten seconds, never saw a populated choice, and halted fail-closed ("Fletching choice was not observed."). A restart then sent a second knife-on-logs request that got no observed response (`no-response-observed`), leaving an `inventory` marker pending.

Open issues: the choice text did not populate after the level-up page, and the level-up page itself was left unpressed while the menu opened. Whether the server's menu waits on the level-up dialogue, or the client tracker lost the texts, is unknown. The case the composite targets, a level-up while the tree request is still pending, has not yet been observed live.

### Root cause of the stuck fletching menu (2026-12-10)

A level-up page (interface 4272) opening while a knife-on-logs request was in flight left the fletching menu (interface 8880) with `choices: incomplete`. Pinned server source explains it. `if_settext` writes its packet immediately, but `if_openchat` only records the modal and the actual `IF_OPENCHAT` is written at the end of the tick in `encodeOut`; when another modal is already open, `IF_CLOSE` is written first. The wire order is therefore `IF_SETTEXT x3, IF_CLOSE, IF_OPENCHAT 8880`. The tracker cleared its pre-open text buffer on `IF_CLOSE`, discarding the labels before the page opened. The ordinary client keeps component text across a close, so the tracker now does too (regression test in `host-dialogue.test.mjs`).

Also observed and handled: level-ups that unlock something open an extra plain page after the level-up page (an object box, interface 306, for Fletching level 5 "You can now make Shortbows"; message boxes 356, 359, 363, 368 and 374 exist in the pack). The script and the composite now continue those only directly after a continued level-up page; any other page still halts for review. A stale tree target (`location-or-option-unavailable`, nothing sent) is now retried after a fresh look, within a bound.

### Live result after the fix (2026-12-10, debug-assisted, not clean evidence)

With the close-then-open fix, a Woodcutting level-up that arrived while a knife-on-logs request was in flight no longer stalled the loop: the fletching menu populated and the loop continued. The loop reached 345 shafts in one run. It then died: a `Tree spirit` NPC (type 438, option Attack, the Woodcutting random event named in the server's tree script) appeared next to the tree being chopped and the character died within moments. The host reported `death-observed` on the sent tree request and the script stopped with nothing further sent. The knife, axe and shafts left the backpack; their destination is unconfirmed.

Not yet observed live: a level-up while the tree request is still pending. With ordinary trees the log and the tree change arrive together, so the request completes before the level-up page opens, and the composite continuation is expected to matter only for trees that remain after a log.

### Shared-helper run, 2026-12-11 (debug-assisted, not clean evidence)

The trusted loop ran with previously debug-granted tools. A Woodcutting level-up to 18 was observed during a tree interaction: the level-up interface 4272 opened and closed before the tree interaction reported completion, and knife-on-logs and fletching subsequently continued. The captured monitor event describes the level-up page as `canContinue: false` and does not show a continuation request; this sequence alone does not prove which component closed the page or that the shared helper continued it. The delayed-page shared-helper path therefore remains live-unverified. Unit tests cover the delayed page and cancellation, but are not live evidence.

The loop later reached an observed 705 shafts. A tree request was sent, a Drunken Dwarf appeared nearby, and death was observed during the interaction. The script stopped with `death-observed`; the knife, bronze axe, and 705 shafts were observed leaving the backpack. Their destination and the cause of death were not established. The owner requested stopping Adrian; the bot stopped with logout unknown. The sent tree interaction remains pending in durable recovery, and neither its outcome nor logout is established. No acknowledgment or automatic replay was performed.
