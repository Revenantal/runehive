# 67 · Run toggle, live

One bounded live test of `player.setRunMode` on the pinned revision, after Adrian's interrupted walk (note 65, death and respawn) was inspected and acknowledged. The character was in the Lumbridge respawn area at (3201, 3233, level 0) and stood still; the service ran with the usual dev flags, so this is not clean-progression evidence, though no grant was sent.

The `general/run-probe.mjs` sample waited for the server's run setting and energy, then requested run and walk once each. At 100% displayed energy:

- The controls tab was assigned, so the request was not refused before sending.
- `setRunMode('run')` sent the run button (component 153) and completed with `run-mode-observed`; the server then reported the setting as run.
- `setRunMode('walk')` sent the walk button (152) and completed the same way.
- The logout closed normally, and no recovery marker was left.

This shows the buttons and the varp-based confirmation work for one character from a stationary start. It does not show behaviour while walking, while another action is pending, at low energy, or at depletion; the automatic switch back to walking at zero energy is still only source-derived (note 66). A single run proves nothing about refusal or race handling.
