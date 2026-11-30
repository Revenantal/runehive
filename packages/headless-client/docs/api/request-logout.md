# `session.requestLogout(signal)`

[API index](README.md)

`requestLogout(signal: AbortSignal): Promise<{ status: 'closed' | 'unknown' }>` requests logout through the ordinary interface and waits for the transport to close or the host's deadline. `closed` means transport closure was observed after the request; it does not prove the request caused closure. `unknown` covers cancellation, unavailable session, refused admission or uncertain write/closure. The method closes the local transport after an attempted logout wait when necessary.

```ts
const result = await session.requestLogout(AbortSignal.timeout(5000));
```

Stop host-scheduled keepalives before requesting logout. A competing write throws `SESSION_WRITE_IN_PROGRESS`; do not send overlapping cipher-dependent requests. Logout or local closure does not prove an earlier game action stopped. This method cannot be used by the read-only player view.
