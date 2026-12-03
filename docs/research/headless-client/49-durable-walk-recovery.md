# Durable walking and automatic read-only recovery

[Experiment index](README.md) · [Decision 0023](../../decisions/0023-durable-walk-evidence.md)

## Controlled procedure and observations

On 2026-12-03, the host used the already-running vanilla remote world and the ordinary `adrian` account. After a fresh login, its position was observed at (3222, 3216, level 0) and walking assets reported ready. The host started the committed three-tile walk sample. The monitor reported a request for (3222, 3219, level 0), then `completed`, `arrival-observed`, and `requestSent: true`; the monitor position matched that destination. Before the session ended, the private recovery marker contained the same destination and settled outcome, with no pending actions.

After the walk had **already completed**, the host forcibly terminated that account's worker to test unexpected session loss. The account was listed as `recovery-required` with unknown logout; its durable marker retained the settled walk. The service subsequently opened a new read-only recovery generation: the shared monitor showed generation 4, a known position of (3222, 3219, level 0), no event-script slots, and the read-only recovery step. The host stopped it; the new session's logout was reported `closed`. The original marker remained `recovery-required` and was not acknowledged.

## Interpretation and limits

The generation number indicates multiple monitor attachments before the observed recovery, but does not establish why earlier attempts did not produce a connected recovery. The fresh matching position is a separate observation and does not prove anything about timing while disconnected. In this test the walk's arrival was already reported before worker termination: **no action was deliberately interrupted in flight**. The live test does not establish post-disconnect reconciliation of a pending walk, or automatic clearing after a completed walk and clean logout. Those paths have server-free tests. The old `test` account's earlier unknown marker also remains unresolved.
