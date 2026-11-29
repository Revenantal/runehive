# 25 · Skill guide and quest journal

[Headless client experiments](README.md) · [Planned UI follow-up](../../milestones/headless-client.md#planned-ui-discovery-follow-up)

**Status: bounded guide opening observed; journal tab selection reconstructed; general UI coverage and follow-up controls unverified.** The prototype does not render the graphical interface or retain game/quest text from these runs.

## Goal and success criteria

For one skill guide and the quest journal, independently establish how the ordinary client opens the view and reconstruct its open state and at least one displayed label or control from ordinary-player inputs. If a currently observed, low-risk control is available, choose it once and require a subsequent observable interface/state change. A local-only action requires client-side evidence; timeout or silence does not establish refusal. Use one shared vanilla server, verify ordinary-player permission and observe current position before requesting a server interaction. Preserve missing, hidden, stale or unsupported state as unknown; do not preload quest requirements or game mechanics.

## Setup and reference evidence

- On 2026-11-29, `npm run runehive -- status` returned `lostcity: remote (held by devserver)`. No second server was started or server configuration changed. This status establishes ownership information, not an authenticated session.
- Local reference revisions were web client `7d6ca61abda277cfed87d542e9e4aa3fe383b38d` and engine `5522cd0cd82f0df07d99c142574d4706815f1c9c`; these do not independently prove the remote deployment revision.
- The asset fetcher retrieved ordinary-client configuration from the shared server and checked archive CRCs against its `/crc` response. The interface archive exposed a `Quest Journal` label under root 638, and a `View Woodcutting advancements` control, component 8671, under root 3917. These client definitions alone did not establish they were currently available.
- In the pinned graphical client's `iconLoop`, selecting an assigned side icon changes the active icon locally. Its `IF_BUTTON` handler sends an ordinary button packet when a control has no special client code, while `IF_SETICON`, `IF_OPENMAIN` and `IF_OPENSIDE` manage distinct placements. The experimental packet table calls the first of these `IF_SETTAB`.

## Live requests and observations

Two bounded sessions used the owner-designated ordinary-player account, passed through a silent process-local prompt, without writing credentials into a file, source or experiment output. Each accepted login reported ordinary-player permission and subsequent position `(3245, 3259, level 0)`. Both sessions requested logout and observed socket closure. No movement, purchases or world-object interactions were requested.

During initial updates, the server assigned root 3917 to side tab 1 and root 638 to side tab 2. The verified client definitions identified component 8671 as a type-1 button with client code zero, under the observed skill root. With no main or side modal observed, the probe sent that single button request. The server then opened main interface root 8714. The decoded interface tree contains 15 nonempty static text fields, and 83 descendant component IDs had received text updates by the time the snapshot was taken. These counts establish available definition/update evidence, not that all text was visible simultaneously, or that the action caused every update. The retained observer does not persist the dynamic text values. No follow-up skill-guide control was selected because the decoded tree exposed no nonempty button labels in that view.

In the second session, after the journal root was assigned and no modal was observed, the probe selected tab 2 **locally**, reproducing the pinned graphical client's side-icon selection. Root 638 was present, its root hidden flag was false, and its direct child 640 had the static text `Quest Journal`; no descendant text-update IDs had been observed by that snapshot. This reconstructs the local selection and a static label from ordinary-client inputs. The headless probe does not render the tab, prove every child was visible, or inspect actual quest details. It did not send a quest-entry button because the probe cannot yet establish all visibility and dynamic-control conditions safely.

## Results and limits

- **Skill-guide opening:** observed one button request followed by a main-interface opening and associated definition/text-update evidence. A general result contract, selectable guide controls and dynamically resolved labels remain unverified.
- **Quest-journal entry point:** an assigned tab and local selection were reconstructed with a non-hidden root and known static label. A rendered view, dynamic journal text and an entry selection are **not verified**.
- **Attribution:** events observed after a request are not automatically caused by it; concurrent interface updates can occur. Dynamic update counts include IDs received before the guide opened.
- **Safety and completeness:** the probe retains only component IDs and counts for server text; it does not retain credentials or player/quest text. Unknown interface fields, visibility rules, update types, ordering and client-local actions prevent a claim of general interface reconstruction.
- **Retained driver:** `tools/headless-experiment/demos/interface-probe.mjs` expects a fresh verified configuration directory, an account supplied through the environment, and the shared host. It sends at most one selected skill button plus a logout request. Tab selection is modeled locally; it does not send a journal-entry or guide follow-up request. Recreate inputs with `demos/fetch-config-assets.py`; `/tmp` assets are disposable.

Future work should identify safe currently visible controls and reconstruct their dynamic text and visibility before testing one journal entry and a guide navigation action. Keep unsupported updates and unobserved content unknown.
