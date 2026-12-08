# 68 · Draynor bank, read-only

After an owner-directed manual move from approximately (3206, 3236) to (3222, 3237), Adrian reached Draynor at (3092, 3242). The intermediate manual path was not recorded. The service used dev/debug/dev-grants flags; no grant was sent, and this is not clean-progression evidence.

An observed Banker option 3 returned unknown with no response; the owner confirmed nothing opened. Its uncertainty was reviewed and acknowledged. A later observed bank booth at (3091, 3242), option 2 (`Use-quickly`), opened main interface 5292 and side interface 2005. The first booth request timed out as unknown because the location action did not recognize interface opening; that uncertainty was reviewed and acknowledged, without asserting its prior action or logout outcome.

After adding a closed-baseline interface-opening completion policy, two further read-only booth requests completed on an observed main interface. The second `containers()` snapshot reported a known interface 5292 and one grid, component 2006, with three occupied visible slots out of 28. It did not report a main bank grid. This does not prove the bank is empty or that every visible grid was modeled; layout, scrolling and item movement remain unvalidated. No deposit or withdrawal was requested. Both later sessions logged out closed.

The policy requires a known closed main interface before sending and observes a currently open one afterward. An unrelated opening could still be observed after a request, and an opening that closes between polls can be missed; the evidence alone does not prove causation.
