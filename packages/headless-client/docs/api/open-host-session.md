# `openHostSession(transport, inputs, signal)`

[API index](README.md)

`openHostSession(transport: HostTransport, inputs: HostLoginInputs, signal: AbortSignal, options?: HostSessionOptions): Promise<HostLoginResult>` makes one login attempt; it never retries. The host supplies a separate transport and credentials for each client, an integer `deviceId` from 0 through 2,147,483,647, the ordinary client's 40-byte cache checksum response as `checksums`, and eight cryptographically random `clientSeed` bytes. `account` is 1–12 printable ASCII characters and `password` is 1–20 printable ASCII characters. The signal must have a host-controlled deadline.

```ts
const result = await openHostSession(transport, inputs, signal);
if (result.status === 'accepted') usePlayerView(result.session.player);
```

Results are `accepted` with a host session, `rejected` with the server's numeric response code, or `elevated-permission` (closed and refused). Invalid input, cancellation, transport failure or unsupported setup throws `HOST_SESSION_FAILED` and closes the transport; the message deliberately omits underlying details. An accepted login does not itself provide a known position: check `session.player.position()`.

When granting `options.dialogue`, the host must supply `dialogue.npcOptions(type)` from verified ordinary-client definitions for NPC actions; without it `interactNpc` refuses before sending. The optional inventory-option resolver similarly controls inventory option requests. The standard bot host supplies both after its client definitions load.

The caller must keep inputs private, avoid logging them and restrict the host session to trusted code. Only the `player` view is intended for a script: read-only unless the host passes `options.walking = { source }`, which adds [`walkTo`](walk-to.md) (and, with `interaction: true`, [`nearbyLocations`](nearby-locations.md) and [`interact`](interact.md)) once the host calls [`prepareWalking`](prepare-walking.md). The `source` is a host-owned asset transport and bzip decoder. The host must schedule keepalives and eventually request logout or close. This API does not start a server, obtain credentials, fetch checksums, schedule timers or provide a security sandbox.
