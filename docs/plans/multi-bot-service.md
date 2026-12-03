---
title: "Build a multi-bot service and shared monitor"
status: in-progress
milestone: M2
system: [headless-client-modules, agent-runtime]
---

# Build a multi-bot service and shared monitor

[Roadmap](../roadmap.md) · [Decision 0019](../decisions/0019-bot-service-and-shared-monitor.md)

<!-- status:start -->
- **Status:** In progress
- **Milestone:** [M2 · Build the Headless Client](../milestones/headless-client.md)
- **System docs changed:** [Headless client modules](../system/headless-client-modules.md), [Agent Runtime](../system/agent-runtime.md)
<!-- status:end -->

## Why

The formal launcher owns one ordinary-player session and an optional monitor attached to that session. The monitor state model already represents several characters, but the formal attachment, viewer and control routes are single-session. The experimental supervisor demonstrated independent child clients, not a durable bot service. The owner wants one service and shared monitor for multiple managed bots, initially to test two-player chat and continue client-perception work. Build that thin slice now, not the complete future [Agent Manager](../system/agent-runtime.md).

## Intended shape

```text
CLI ── local service control ──> bot service ── optional shared monitor ──> browser
                                    │
                          ┌─────────┴─────────┐
                          ▼                   ▼
                    bot worker A          bot worker B
                    script + client       script + client
                    own game session      own game session
                          └─────────┬─────────┘
                                    ▼
                         one existing LostCity server
```

The service supervises workers and their login lifecycle, not their gameplay decisions. Each worker owns its own session, state, action gate and rekeyed viewer replay. The monitor is a service-owned optional human interface; it is not a source of agent perception. See [headless-client modules](../system/headless-client-modules.md#fleet-and-sessions), [decision 0014](../decisions/0014-viewer-side-client-and-shared-control.md) and [decision 0019](../decisions/0019-bot-service-and-shared-monitor.md).

## Proposed CLI and credentials

```text
runehive bot-service start [--monitor] [--debug]
runehive bot-service status
runehive bot-service stop
runehive bot-service bot start <name>
runehive bot-service bot stop <name>
runehive bot-service bot list
```

These commands exist; see the [monitor CLI guide](../../packages/headless-monitor/docs/cli.md#bot-service-with-a-shared-monitor). Live two-account verification has not been done; do not treat the service as verified. The root package already declares the `runehive` executable; document and verify an explicit local installation or linking setup that makes it available on the user's `PATH` without `npm run`. Do not change the user's global installation automatically. The service is long-running; define exact background ownership, readiness and shutdown reporting during implementation. A bot name is its game login name. `bot start` prompts interactively for a hidden password; do not echo it or put it in command arguments, logs, browser traffic, monitor events, scripts or retained state. A noninteractive terminal must fail clearly without attempting a login. Deliver the password to the service and worker only through a bounded, private, local control channel; do not invent encrypted command-line fields or persistent credential storage. Specify permissions, peer/trust assumptions, lifetime and disconnect handling before selecting an IPC mechanism. Do not expose the service's administrative channel to the monitor browser.

`--monitor` opts into the shared monitor; `--debug` requires it. `--dev` is an alias for `--monitor`; do not silently change it into a privilege flag. Debug grants remain separately gated by [decision 0016](../decisions/0016-debug-item-grants.md); teleportation and other privileges are not authorized by this plan. Preserve or explicitly migrate the existing single-bot command and document compatibility rather than breaking it silently.

## Plan

1. **Contracts and local control.** Specify service and worker states, unique bot identity plus a new run generation for each start, bounded messages and timeouts, duplicate starts, login failure, cancellation, shutdown and ownership. Decide a private local IPC mechanism with restrictive permissions, bounded buffers, clean stale-endpoint handling and no secret logging; do not assume loopback alone authenticates a client. Service status must distinguish unavailable, starting, running and stopped without exposing passwords. Respect the existing shared server and [device-id and login-pacing decision](../decisions/0009-distinct-device-ids-per-client.md).
2. **Service and two workers.** Start the service without starting a LostCity server. Implement hidden password input and `bot start`, `bot stop` and `bot list`; isolate each worker's credentials, session, actions and failure. Stop one without stopping the other. On service shutdown request all workers stop and safely log out, bound the wait and report closed, failed or unknown outcomes separately. Do not treat process termination or a reconnect as proof that a sent action stopped. Initially require explicit restart after failures rather than unsafe automatic replay or retry.
3. **Shared monitor lifecycle.** When enabled, the service starts one monitor; disabled means no monitor listener. Publish bounded per-bot state and events through the local attachment channel without raw credentials, original session cipher seeds or outgoing game transport. Workers continue if the monitor fails or disconnects. A stopped bot remains visibly stopped for a bounded retention period; later reuse of its name creates a distinct run. Preserve the monitor's existing no-authentication/no-HTTPS warning and local/private default.
4. **Selected-run viewer and controls.** Route viewer replay, asset proxy, script picker, debugger, events and permitted human input to an explicit `(bot, run)` rather than a global current bot. Bind every viewer/control socket to that run for its lifetime. Switching closes old viewer streams and resets replay/timeline state; stale requests, delayed responses and old run generations must not control or display a replacement. Preserve bounded replay and viewer limits, origin and intent checks, cipher separation, human-interruption attribution and fail-closed behavior from decision 0014. Existing debug grants must not become cross-bot or generally available through this change.
5. **Two-client test workflow.** With two owner-approved ordinary accounts on the one existing server, start both, select each in the same monitor and verify independent positions, scripts and events. Send a short neutral public message from each through ordinary viewer controls and compare what the other viewer sees. This is a bounded human-controlled test, not permission to expose unfiltered chat to scripts. The separate [perception plan](client-perception-view.md) must implement and verify `player.messages()` public-chat coverage, filtering and loss semantics before claiming it.
6. **Documentation and transition.** Update CLI help, guides, implemented API references if capabilities change, monitor/security documentation and the relevant system docs. Record a reproducible, sanitized live result and limitations. Do not treat the old experimental supervisor as production without review.

## Verification and done when

- Server-free tests cover direct executable registration and CLI parsing and help, hidden input/no-terminal failures, secret redaction, local-channel access and bounds, duplicate names, login failure, independent stop/crash, service stop with unknown logout, and no unintended server start.
- Tests cover two concurrent bot runs, per-run event and replay isolation, rapid switching and delayed replies, stale generations, control and script routing, replay overflow, cross-origin rejection, grant gating and no cross-character control. Monitor startup failure, disconnect, slow consumers and shutdown must not kill or block unrelated bot sessions.
- With the owner-approved accounts and the single already-running server, a bounded live check demonstrates both sessions, switchable correct views and controls, independent stop and the neutral two-way chat workflow. Record observed results without account passwords, private messages or unapproved player text; failures or missing evidence remain unknown.
- `npm run check` passes; docs describe actual behavior, security limitations and what has not been verified.

## Deliberately deferred work

These items remain necessary for the wider project, but are **not** prerequisites for this two-bot slice unless a safety boundary below requires them:

- **Automatic restart and reconnect recovery:** reconcile fresh state and pending/uncertain actions across disconnects and service restarts; never assume a request failed or repeat it automatically. See the [client perception plan](client-perception-view.md).
- **Durable bot identities, stored configuration and credentials:** secure storage, rotation, noninteractive secrets and restart persistence need their own design; never persist plaintext passwords as a shortcut.
- **Production access control:** the existing development monitor is unauthenticated and unencrypted. Authentication, encryption, authorization and remote deployment are separate work; do not expose administrative IPC publicly.
- **Fleet management:** scheduling, model budgets, resource quotas, tick-health monitoring, many-bot scaling, backoff policies and operator dashboards belong to the future [Agent Manager](../system/agent-runtime.md).
- **Agent intelligence and isolation:** generated scripts and LLM calls remain blocked until the [sealed execution wall](sealed-script-execution.md) is built and tested. Bot workers are not a substitute for that wall.
- **Persistent event history and shared discovery memory:** no shared live perception, injected world knowledge or automatic cross-bot sharing. Later milestones own evidence-backed memory, persistence and reconciliation.
- **Richer gameplay:** maze navigation, doors, wider navigation, shops and other random events remain separate headless-client work. Two viewer clients do not establish a complete public-chat script API.
- **Production-grade replay and unattended restoration:** current bounded rekeyed replay can overflow or disappear on disconnect. Durable replay, live reattachment after loss and reconstructing a complete viewer session require separate design.
- **Expanded dev tools:** debug-only item grants remain governed by decision 0016. Teleportation or other privileged operations require a separate owner-approved decision and must not be smuggled into monitor/debug flags.

## Open implementation questions

- Which private local IPC mechanism and process ownership model provide reliable shutdown and peer isolation on the supported host? What happens to service status after a crash or stale endpoint?
- How should monitor reconnection behave when a bot has retained a complete replay, and when it has not? Never fabricate a current view.
- What is the smallest safe credential handoff and retention time for a worker? The interactive prompt is settled; noninteractive storage is not.
- What are the exact CLI exit codes and operator-facing messages for partial shutdown, login refusal and lost service connection?

## Implementation

Built, with server-free tests only:

- `tools/bot-service/`: bounded framing, strict request validation, a same-user Unix socket (directory `0700`, socket `0600`, stale ownership refused), hidden password prompt, a worker per bot with credentials passed over its process pipe, a manager that bounds bots (8), login pacing and pending commands, and the `runehive bot-service` commands.
- `tools/headless-monitor/`: one shared listener with per-run routes (`/runs/<id>/<run>/...`), a registry that refuses stale or reused generations, per-run bounded rekeyed replay forwarded from the worker with gap and backpressure invalidation, per-run control sockets and script control, and a monitor-wide viewer cap.
- `packages/headless-monitor`: the page resets view, timeline, busy and dialog state on every selection change and ignores responses that finish after a change.

Not built or not verified:

- One live run has happened: `test` logged in through the service, was stopped with a confirmed `closed` logout, and showed a known position, an available renderer and events in the shared monitor. A two-account run with `--monitor --debug` followed: the owner confirmed in a browser that both characters show and can be selected. Public chat was then verified in both directions through the monitor's `public-chat` events (each bot received the other's line with the right sender). The `chat/send` and `chat/reply` samples were then run live: `test` said a greeting, `adrian` received it and replied, and `test` received the reply. The public route to the monitor was not confirmed. Real replay volume, login pacing against the real server and viewer behavior across worker restarts are untested.
- Debug grants are available only with `bot-service start --dev-grants`, using a separate staff account supplied over the private start message ([decision 0016](../decisions/0016-debug-item-grants.md)); they have only server-free tests.
- Stored accounts (plaintext, Git-ignored, `0600`) exist per [decision 0020](../decisions/0020-private-bot-account-file.md); encrypted storage does not.
- The service does not automatically restart gameplay scripts, and a monitor restart does not recover a replay. An owner-only durable marker is reserved before worker launch. Script walks and public chat record an intent before dispatch and recognized outcomes after settling; chat records only that a write was sent or not sent, not its text or delivery. A clean logout can archive a run containing only settled tracked actions. Untracked actions and uncertain walks or chat writes retain the barrier. Unexpected connected-worker loss triggers up to three bounded read-only recovery attempts while the service and monitor are available. Fresh destination matches are stored as observations, not proof of the prior action's outcome or safety; an operator can review and explicitly acknowledge uncertainty. Automatic attempts do not survive a service restart. Other action types do not yet have durable outcome criteria, and version-one markers cannot reconstruct missing details.
- The standard parallel `npm run check` has failed in this sandbox from process and thread exhaustion; the suite passes with test concurrency 1.
