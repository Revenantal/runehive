# `session.close()`

[API index](README.md)

`close(): void` closes the locally owned transport and invalidates observed state. A previously known position becomes stale. The host calls it for cleanup; repeated calls are harmless.

```ts
session.close();
```

This sends no logout request and does not prove an in-game logout or cancellation of any prior action. It is not available through the read-only player view.
