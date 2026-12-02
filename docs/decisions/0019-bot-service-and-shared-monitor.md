# 0019. A bot service supervises bots and optionally starts one shared monitor

- **Status:** accepted
- **Date:** 2026-12-02

## Context

The formal launcher runs one bot and its optional Character Monitor together. The monitor core can represent multiple characters, but the live viewer, controls and attachment belong to that one bot. An experimental child-process supervisor has exercised multiple ordinary-player sessions; it is not the formal bot service. The owner wants to manage two independent bots and switch between them in one monitor before continuing broader client-perception work.

## Decision

- A bot service supervises independent bot workers. Each worker owns one ordinary-player session, observed state, script and action coordination. The service manages configuration, login admission and worker lifecycle; it does not merge character perceptions.
- The service optionally starts one shared Character Monitor. Individual bots do not each start the shared monitor. A monitor failure must not stop bot sessions; one bot stopping must not stop the monitor or other bots. Monitor access remains subject to [decision 0014](0014-viewer-side-client-and-shared-control.md); selecting a bot must never route a view or control to another session.
- The intended CLI is `runehive bot-service start`, `stop`, `status`, and `runehive bot-service bot start <name>`, `stop <name>`, `list`. `start --monitor` opts into the shared monitor; `--debug` is monitor-dependent. A bot name is its LostCity login name. The commands and exact lifecycle mechanics are planned, not implemented.
- Starting a bot obtains its password through a hidden interactive prompt. Never put it in arguments, logs, monitor data or scripts. Secure noninteractive credentials and persistent credential storage are future decisions, not implied by this record.
- Stopping the service requests that all running bots stop and attempt a safe logout, reports unknown outcomes honestly, then stops the monitor and service. Do not claim an uncertain action or logout completed.

## Consequences

The [multi-bot service plan](../plans/multi-bot-service.md) delivers a small two-bot slice before broad agent management. It must define a local, bounded, validated control channel, per-run routing and failure isolation. Existing single-bot CLI compatibility and the meaning of `--dev` need an explicit migration; `--monitor` and `--debug` do not grant additional game privileges. Generated scripts remain blocked by [decision 0018](0018-sealed-child-process-for-generated-scripts.md). The monitor is a trusted development interface, not an authenticated production control center.
