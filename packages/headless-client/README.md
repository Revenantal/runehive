# Headless client

This package provides an ordinary-player session and an observed-position capability for trusted hosts. **Walking is opt-in and bounded**: a host may grant `session.player.walkTo` for short same-region walks based on last-observed evidence ([decision 0012](../../docs/decisions/0012-bounded-same-region-walking.md)). With `interaction` also granted, a script can list observed nearby locations and request one option at a time ([decision 0013](../../docs/decisions/0013-bounded-location-interaction.md)). There is no NPC, item or interface API yet.

The trusted bot can be launched against the existing world with `npm run bot`, or with `npm run bot -- --monitor` to attach the Character Monitor to the **same session** (viewers of the monitor can then control the character). The monitor is not started by default. The launcher runs a two-tile walk-and-back loop by default (north, or south at a zone edge, because walking is planned only inside the character's own 8×8 zone), pausing two seconds after each confirmed arrival and stopping movement on refusal or uncertainty. Use `--idle` for position observation only, or `--walk` one short walk to a nearby tile first (`npm run bot -- --walk`), or with `--tree` one chop attempt on a nearby tree; see the [monitor guide](../headless-monitor/README.md) for account, privacy, and experimental-renderer details. Use a clean ordinary-player account and do not start another game server.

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
