# LostCity and the Headless Client

[Project overview](../../README.md) · Built in: <!-- built-in -->[M0](../milestones/project-setup.md), [M1](../milestones/local-lostcity.md), [M2](../milestones/headless-client.md)<!-- /built-in -->

## LostCity integration: external by default

### Primary approach: ordinary headless client

- Run **stock LostCity** using compatible, pinned Revision 274 engine/content/client components.
- Build our **own TypeScript headless game client** outside upstream.
- Implement the minimum necessary network/protocol subset: login, session maintenance, incoming game state, movement, inventory/skills, scene/entity information, game messages, interfaces, actions.
- Use necessary client assets internally without exposing unexplored terrain, placements or labels to agent knowledge or the website.
- Connect to the server like any other player. The AI platform must not modify the player's skills/items/position directly.

**Why:** Strong separation, realistic player semantics, learning value, no need for a permanently maintained game-server fork.

**Highest integration risk:** Protocol/session correctness, world-state updates, collisions and pathfinding, UI-based interactions (shops/dialogue/quests), reconnect handling, and multi-client reliability. A fully functional graphical client does **not** imply an existing headless API.

### Contingencies

1. Investigate the stock TypeScript client as a protocol and cache reference.
2. Build a minimal headless proof of concept before designing a broad API.
3. If a protocol client becomes prohibitively expensive, investigate an **external wrapper around client logic** or a **narrow server-side bridge** that enforces ordinary gameplay rules.
4. Only consider a small maintained patch set/fork if a demonstrated requirement cannot be met externally. Do not fork preemptively.

Existing RS-SDK/LostCity-derived projects may serve as learning references; do not assume drop-in revision 274 compatibility or copy their privileged enhancements into our gameplay contract.

## Starting knowledge: discover the map and mechanics

Agents start without an injected world map, unexplored terrain, place names, points of interest or a gameplay database. They chart ordinary observations and may use evidence-backed discoveries shared by other agents. A newly spawned character does not automatically know a town's name. See [discovered world map](discovered-map.md) for the proposed evidence, sharing, storage, fog and rendering boundaries.

| Information | Agent access | Reason |
|---|---|---|
| Unobserved terrain, paths and region names | Unknown until supported by an ordinary observation or shared discovery | Geography is discovered, not supplied |
| Nearby NPCs, objects and visible options | When actually observed in-game | Ordinary player perception, subject to a verified perception policy |
| Named places and points of interest | Only with observed or shared evidence; spatial scope may remain uncertain | A greeting or label does not prove an entire area's boundaries |
| Shop inventory, prices and NPC services | Discover by interaction; recheck changing state | Experiential knowledge |
| Quest requirements, rewards and mechanics | Learn through gameplay and record evidence | Experiential knowledge |
| Prior agents' discoveries | Available through evidence-backed shared memory | Collaborative learning |

Internal client assets can support decoding and safety but must not leak unseen geography into agent context, APIs or the website. The exact visible area, floor/occlusion semantics and safe navigation into unknown areas are open research questions.

### Exploration is a legitimate activity

Example: "Find a better sword."

1. The Approach layer chooses to explore based on observations or earlier shared discoveries, not an injected city or shop label.
2. The Execution layer travels through supported observed areas and reports uncertainty at unknown boundaries.
3. The bot observes evidence of a shop, investigates its shopkeeper and opens the interface if supported.
4. Event history records observed location, stock and prices with evidence.
5. Memory preserves the findings and, potentially, a reusable purchasing method.
6. A second bot can retrieve the shared discovery and attempt the same purchase; availability and price are rechecked live.

Exploration policy can balance **relevance, novelty, expected information gain, travel cost, and danger**. Geography and place names, as well as game mechanics and opportunities, are discovered rather than supplied in advance.
