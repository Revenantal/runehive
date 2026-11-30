# `session.keepAlive(signal)`

[API index](README.md)

`keepAlive(signal: AbortSignal): Promise<void>` writes one client keepalive packet. The host owns the cadence and supplies a deadline; no timer is installed automatically. Resolution confirms the local write completed, not that the server is healthy or an unrelated action completed.

```ts
await session.keepAlive(AbortSignal.timeout(2000));
```

It rejects with `KEEPALIVE_FAILED` if the session is unavailable, cancelled, another cipher-dependent write is in progress, or the transport write fails. An uncertain write failure closes the transport to avoid reusing an uncertain cipher stream. The caller should stop scheduling keepalives when ending the session.
