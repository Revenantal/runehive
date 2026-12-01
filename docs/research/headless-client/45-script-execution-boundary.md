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

## Follow-up probes (same day)

- **`node:vm` is not a boundary.** A script run in an empty `vm` context reached the real host `process` with one line (`this.constructor.constructor("return process")()`), could read all 62 of the host's environment variables, and held `exit` and `kill`.
- **WebAssembly JavaScript engine.** `quickjs-emscripten@0.32.0` (MIT, about 9 MB installed with no native build step, last published 2026-02-16) was installed in an empty temporary directory with install scripts disabled, outside the repository. Guest code saw no `process`, `require`, `fetch`, timers or `Buffer`; the same constructor-chain trick returned only `undefined`; an infinite loop was interrupted by a host deadline after 301 ms; a 4 MiB memory cap stopped a memory blow-up; async host functions worked for a guest `await`; and 100,000 guest-to-host calls took 298 ms (about 3 µs each). At exit the probe crashed with a QuickJS assertion because it left a function handle undisposed, so an integration must manage handle lifetimes carefully, and an engine abort would take down the host if the engine runs inside it. Compute speed against V8 was not measured. The package was removed afterwards and is not approved.
- **Cost of crossing a process boundary.** 5,000 request/response round trips over stdio to a `--permission` child took 132 ms (about 26 µs each), far below the seconds a walk takes.
- **Tools on this machine.** Rootless user namespaces, `bwrap` (bubblewrap) and `podman` are present; Docker is not. `podman` was not exercised.
- **Bubblewrap.** A child launched with `bwrap --unshare-all --die-with-parent --clearenv`, read-only binds of only the Node binary, its libraries and the script, a scratch tmpfs, and `--permission` on top, was blocked from reading host files, seeing the repository (including `lostcity/`), writing outside scratch, reading a secret from the host environment (not set), connecting to the host's loopback port (`ECONNREFUSED`) and killing the host (`ESRCH`). The host stayed alive and the child exited normally. The file results come from Node's permission layer as much as from the mount namespace, so the two layers were not tested separately.

**Outcome:** the owner chose the child-process wall with bubblewrap, Linux only; see [decision 0018](../../decisions/0018-sealed-child-process-for-generated-scripts.md).
- `isolated-vm@7.0.2` (ISC, about 21 MB, native addon, Node 24 or newer) was only looked up in the registry, not tried.

## Options (not chosen)

1. **Trusted and in-process** (today). Acceptable only for committed, human-reviewed samples.
2. **`node:vm`.** Ruled out by the probe above.
3. **Child process with Node permissions only.** Blocks files, spawning, workers and addons; does not block the network or killing the host. Not enough alone.
4. **Child process, Node permissions and OS isolation** (user, pid and network namespaces via `unshare`, or `bwrap`). Blocked every tested ability. Linux-only, and needs a fallback decision where namespaces are unavailable.
5. **A JavaScript engine in WebAssembly** (QuickJS). The script gets no ambient access by construction. Adds a dependency that needs owner approval, runs a different and slower engine than V8, and needs handle-lifetime discipline. It can be combined with option 4 so an engine crash cannot kill the host.
6. **A container or virtual machine per run** (`podman` is present). The strongest and heaviest; depends on the deployment; not tested.

## Implications and gaps

The `--debug` tracer relies on an in-process inspector session, so it would need a separate design for an isolated child. Game text stays untrusted data in every option. Not tested: known permission-model bypasses in other Node versions, escape attempts beyond these probes, macOS or Windows, a hostile script flooding the host channel, and any generated code. The system doc's requirements (capability injection, limits, cancellation, output validation, cleanup, escape and exhaustion tests) still apply.
