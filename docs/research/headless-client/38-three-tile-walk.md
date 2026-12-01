# Three-tile walk on an established character

[Experiment index](README.md) · [Fresh-account walk](33-fresh-account-walk.md) · [Scene synchronization](34-scene-synchronization.md)

## Authorization and success criterion

The owner approved one short live walk on the disposable `test` character, which had been idle in the main world. Success was defined before sending: a later supported player observation reports the **exact** destination three tiles from the observed start. The probe tried cardinal directions in order (north, east, south, west) and moved to the next only after a refusal that sent nothing. Timeout, invalidation or disconnect would be `unknown`, not blockage or cancellation. No other game action was authorized.

The probe was a one-off, git-ignored script using the internal movement controller, the same-zone refresh heuristic from [33](33-fresh-account-walk.md) as its verifier, and perception limited to the tiles around the start. It is not a retained sample.

## Observed result

The shared service was held by the devserver; no server was started. The probe observed a start of `(3245, 3259, level 0)`.

| Direction | Destination | Result |
|---|---|---|
| North | `(3245, 3262)` | `unknown / no-route-in-scene`, nothing sent |
| East | `(3248, 3259)` | `unknown / no-route-in-scene`, nothing sent |
| South | `(3245, 3256)` | one request sent; `completed / arrival-observed` |

The final observation matched `(3245, 3256, level 0)`. Logout was requested and the transport closed.

## Limits

- A `no-route-in-scene` refusal means the conservative candidate could not admit a route. It is **not** evidence that the game blocks those tiles.
- This is one arrival for one route and build. The [boundary gap](33-fresh-account-walk.md#boundary-limitation-discovered-afterward) in the verifier remains: arrival does not show the candidate was current when the request was sent.
- It does not validate general navigation, a public movement API, or behavior after interruption. Public walking stays disabled.
