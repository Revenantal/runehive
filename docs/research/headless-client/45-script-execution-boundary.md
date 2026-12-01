# Script execution boundary probe

[Experiment index](README.md) · [Script surface: execution boundary](../../system/headless-client/engines/script-surface.md#execution-boundary)

## Question

What does it take to run a generated script so that it can only use the capabilities the host hands it? Today the trusted sample scripts are dynamically imported into the bot's own process, so a script shares the host's memory, environment and network. This note records a brief probe of what Node 24 and the operating system can remove. It does not choose a design, run any generated code or call a model.

## Method

On 2026-12-01, Node.js v24.22.3 on the Linux workspace, a throwaway probe outside the repository forked a child that tried ten ambient abilities (read and write files, read an environment variable, spawn a process, start a worker, open a TCP socket, make an HTTP request, load a native addon, `new Function`, and message the host). It ran as a plain child, a child with an empty environment, and a child started with `--permission` and read access to its own file only. Further probes tried a busy loop, a memory blow-up and killing the host. Results are from one machine and one run each.

## Observations

| Ability | Plain child | `--permission` child |
|---|---|---|
| Read `/etc/passwd`, write a file | allowed | blocked |
| Spawn a process, start a worker | allowed | blocked |
| Load a native addon | blocked here (nonexistent file) | blocked by permission |
| Read an environment variable | allowed; **empty if the host passes `env: {}`** | same |
| `new Function` / `eval` | allowed | **allowed** |
| Open a TCP socket to the host's loopback port | allowed | **allowed** |
| Kill the host with `SIGKILL` | not tried | **allowed: the host exited with 137** |
| Message the host over IPC | allowed | allowed |

With the child also placed in new user, pid and network namespaces (`unshare --user --map-root-user --pid --fork --mount-proc --net`), a connection to an external address failed with `ENETUNREACH`, and the child could not find the host's pid (`ESRCH`). Output over the child's stdio pipes still reached the host. A busy loop was stopped by a host timer at 1.0 s with `SIGKILL`. `--max-old-space-size=48` made a memory blow-up abort the child in about 0.1 s while the host survived. The `--permission` flag list in this Node build has no network switch.

## Interpretation

- Node's permission model closes file, process, worker and addon access, but **not the network and not signals**. A script that can open a socket could talk to the game server directly, bypassing every gate in the client, so a permission-flagged child is not enough on its own.
- Killing the host from the child is a real escape in this setup, and my first namespace test also killed my own shell by passing a parent pid of 0, a reminder that process-group signals matter when designing the launcher.
- OS namespaces closed both gaps on this machine, but they are Linux-specific and rootless user namespaces may be unavailable elsewhere. This probe did not check macOS, Windows, a container runtime or another Linux configuration.
- `new Function` and `eval` work inside the child, which is acceptable only because the child holds no capabilities. A capability-less child is the useful property, not code inspection.
- Resource limits behaved as needed for these two cases. They bound a runaway script; they do not bound what it asks the host to do, so the host still needs per-script action, rate and payload quotas.

## Options (not chosen)

1. **Keep scripts trusted and in-process** (today). Fine for committed samples; not for generated code.
2. **Child process, no ambient access.** Empty environment, `--permission` with no allows, user/pid/net namespaces where available, a stdio JSON channel to a host-side capability proxy, host timers and memory limits, and host-enforced action quotas. Needs new launcher code and a fallback decision where namespaces are unavailable.
3. **A JavaScript engine in WebAssembly or a native isolate.** A stronger separation from the host's runtime, but it adds a dependency that needs owner approval, and its escape and resource behavior were not tested here.
4. **A container or virtual machine per run.** The strongest separation and the heaviest; depends on the owner's deployment.

## Implications and gaps

The `--debug` tracer relies on an in-process inspector session, so it would need a separate design for an isolated child. Game text stays untrusted data in every option. Not tested: known permission-model bypasses in other Node versions, escape attempts beyond these probes, macOS or Windows, a hostile script flooding the host channel, and any generated code. The system doc's requirements (capability injection, limits, cancellation, output validation, cleanup, escape and exhaustion tests) still apply.
