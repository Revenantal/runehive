# Read-only recovery observation

[Experiment index](README.md) · [Recovery design](../../system/headless-client/concepts/execution-recovery.md)

## Method and observed result

On 2026-12-03, the existing ordinary-player `test` run had a previously reported unknown logout. Before replacing the old bot service, the host preserved that run's ID in the new durable recovery store. The new service listed the account as `recovery-required` after restart. Using the existing single remote LostCity server and the stored disposable account, the host requested a read-only recovery session; the first bounded login attempt was accepted.

The fresh monitor session reported a known position of (3221, 3216, level 0), `walking-assets: ready`, and the ordinary welcome message. No active or event script was started and the run advertised no event-script slots. A same-origin attempt to start the walk sample through the monitor's script route received HTTP 503; it did not authorize the script. The host then stopped the recovery session rather than leaving it online; its logout was reported `closed`. The account remained `recovery-required` and its original marker was not acknowledged or cleared.

## Interpretation and limits

The accepted login and fresh position are observations from the new session, not proof of the old action's result or of when movement stopped. The asset-ready status does not prove full dynamic scene reconstruction. The script-route refusal verifies that one control path was unavailable, not every possible input path. The host did not compare inventory, interfaces, region or scene completeness with the prior run. Retry behavior, disconnect during an action, and evidence-based automatic action reconciliation were not tested live. Server-free tests cover the marker surviving a manager restart, action-attempt conservatism, observation-only host controls, and explicit acknowledgement.
