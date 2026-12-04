# Rolling walks and diagonals, live

[Experiment index](README.md) · [Decision 0032](../../decisions/0032-rolling-walks-and-diagonal-steps.md) · [Multi-hop journeys](57-multi-hop-and-seam-live.md)

On 2026-12-04 the ordinary-player `adrian` account used the existing remote world through the bot service (dev/debug/grants configuration; no grant sent, so this is not clean evidence). A temporary trusted sample made one `navigateTo` from `(3224,3237)` to `(3224,3258)`; it was removed afterward.

## Observations

- The journey **completed** with `arrival-observed` in about 20 seconds, as five walk requests: two legs that handed over early (`handoffWithin: 3`), then three requests to the exact destination.
- Every request ended `unknown` / `observation-invalidated` except the last, which completed. Each interruption was followed by a new request 0.8 to 0.9 seconds later. A one-second poll of the monitored position showed the character advancing every sample throughout; it did not stand still between requests, because the server keeps following the previous walk until the new one replaces it.
- The path included diagonal steps, for example `(3224,3249)` → `(3223,3250)` → `(3222,3250)` → `(3221,3251)`.
- The character ended one tile past the destination, at `(3224,3259)`, for one sample before settling on `(3224,3258)`. This was not investigated.
- An earlier attempt from `(3222,3221)` toward the same destination made two interrupted requests, then a third that was refused unsent as `no-route-in-scene` while the character stood at about `(3226,3220)`. I did not find out why the third plan and the walk's own route disagreed. Because the request was unsent, nothing was replayed, and the journey stopped with that reason.
- The interruptions were more frequent than zone crossings alone explain: some arrived while walking inside one zone. Their cause was not determined.
- The durable marker behaved as designed: earlier interrupted walks were recorded as `superseded` (`later-walk-request-sent`), an unsent request as `not-sent`, and only the latest interrupted walk stayed pending until I acknowledged it after the session.

## Limits

One 21-tile trip in town. It does not show behavior over long distances, doors, busy scenes or a build-area rebuild.
