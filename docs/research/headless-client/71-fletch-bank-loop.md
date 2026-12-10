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

Pinned upstream source inspection narrows, but does not resolve, that issue. Woodcutting awards XP before adding the log and schedules `p_oploc(3)`; `addXp` queues an `ADVANCESTAT` script, whose level-up page calls `p_pausebutton`. The upstream `IfButtonHandler` resumes a matching paused script rather than calling `clearPendingAction` directly. This does not establish the ordering of the queued level-up, active interaction and subsequent chopping, nor prove that a continuation preserves chopping. A host-owned composite operation must not be enabled on that inference alone; it needs pinned-behavior validation and durable composite recovery tests.

## Limits

The successful 1,000-shaft deposit used granted shafts. Fletching and banking were observed in separate portions of the development test, not as a complete unattended 1,000-shaft gathering, banking and repeat cycle. In particular, successful return to a booth after a full naturally gathered batch remains unverified. A lack of scene candidates or an interaction with no completion evidence can wait indefinitely; silence does not prove that chopping is idle. Script cancellation is not a safe action-boundary protocol, as the interrupted request demonstrates. Generated scripts remain disabled.
