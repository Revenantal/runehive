# Headless client

This package provides an ordinary-player session and an observed-position capability for trusted hosts. **Walking is opt-in and bounded**: a host may grant `session.player.walkTo` for short same-region walks based on last-observed evidence ([decision 0012](../../docs/decisions/0012-bounded-same-region-walking.md)). With `interaction` also granted, a script can list observed nearby locations and request one option at a time ([decision 0013](../../docs/decisions/0013-bounded-location-interaction.md)). There is no NPC, item or interface API yet.

Trusted bots run under the [bot service](../headless-monitor/docs/cli.md#bot-service-with-a-shared-monitor), one worker per ordinary-player session; with `--monitor` the Character Monitor attaches to each **same session** (viewers can then control the character). Each bot starts idle.

Node.js 24+ can import the TypeScript entry point directly. The host owns a separate transport, credentials, cache checksums, random seed, deadlines and keepalive scheduling for each session. Do not pass those inputs or the host session to a script; pass only `session.player`.

```ts
import { createHostTransport, openHostSession } from './src/index.ts';

// `socket`, `inputs` and the abort signal are supplied by the trusted host.
const result = await openHostSession(createHostTransport(socket), inputs, signal);
if (result.status === 'accepted') {
  const player = result.session.player; // Safe-to-share read-only capability, not credentials.
  console.log(player.position());
  // The host schedules keepalives and requests logout or closes the session.
}
```

The example omits connection setup and secret acquisition intentionally; `socket`, `inputs` and `signal` must be supplied by the host. See the [implemented API index](docs/api/README.md) for contracts, limitations and lifecycle handling. Proposed APIs remain in the [system API plan](../../docs/system/headless-client/api-plan.md).
