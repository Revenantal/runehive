# 0020. Stored bot accounts live in a private, Git-ignored file

- **Status:** accepted
- **Date:** 2026-12-02

## Context

[Decision 0019](0019-bot-service-and-shared-monitor.md) prompted for every password and deferred stored credentials. The owner uses disposable accounts without sensitive passwords and wants a coding agent to start and stop their characters without being shown a password.

## Decision

- `.runehive/accounts.json` (Git-ignored) maps a login name to its password. It must be a regular file owned by the current user with mode `0600`; the CLI refuses it otherwise.
- `runehive bot-service account add|remove|list` manages it. `add` reads the password from the hidden prompt. `list` prints names only.
- `bot start <name>` uses the stored password when the name is stored and otherwise prompts. The password still reaches the worker only over the private control socket and process pipe, never arguments, environment, logs or the monitor.
- Only the host CLI reads the file. Scripts, workers' scripts and the monitor never do.

## Consequences

- The file is plaintext and readable by any process running as the same user, the same trust level as `.env`. Use it only for low-value disposable accounts. Encrypted storage is deferred.
- An agent that may run the CLI can start stored characters, so store only accounts approved for that. This grants no extra game privileges; characters stay ordinary players.
- Changing this later needs a new decision record.
