# `createHostTransport(socket)`

[API index](README.md)

`createHostTransport(socket: Duplex): HostTransport` attaches the package's buffered transport to a Node.js duplex byte stream. The host creates and connects the socket, passes exclusive ownership to the transport, and supplies deadlines to later operations. Bytes, errors and closure are subsequently handled by the transport; do not read, write or reuse the stream independently.

```ts
const transport = createHostTransport(socket);
```

Construction attaches listeners immediately but does not log in. A closed or failed stream cannot be reused. The transport bounds login buffering and sanitizes underlying stream errors. Creating one transport per session prevents accidental cipher or socket sharing.
