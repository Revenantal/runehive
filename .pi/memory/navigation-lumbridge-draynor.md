# Walking between Lumbridge and Draynor (owner-supplied route notes)

Human reference for steering test journeys, not agent knowledge; do not preload it into agents' maps. The planner only sees about 12 tiles, so the caller supplies waypoints.

- **Stuck near the castle tower.** Starting from (3201, 3233) or (3204, 3236) on level 0, `navigateTo` repeatedly returns `no-route-in-observed-scene` and bounces between those tiles against a wall. Owner hint (2026-12-08): **go north to the general store first**, then head west.
- **Westward leg that worked** (earlier survey, level 0): (3204, 3251) then (3185, 3250), (3165, 3250), (3145, 3250), (3125, 3250), all along z of about 3250.
- **Danger.** Adrian was attacked and died near (3120, 3252), just before Draynor. Owner's instruction: keep running if attacked; retry up to three times, then report to the owner. Items disappeared from the observed backpack; their destination is unconfirmed.
- Draynor bank is roughly (3092, 3243) per the owner's wiki reference; bankers offer option 3 `Bank`, booths offer `Use-quickly`.

- **Owner's manual fix (2026-12-08).** Stuck at about (3206, 3236), the owner took over with five minimap clicks from the viewer and the character ended at (3222, 3237) on level 0, i.e. about 16 tiles east along z of about 3236. The exact intermediate tiles and route around the obstacle were not recorded; the endpoint alone does not establish the path.

Update this page with confirmed waypoints after each trip.
