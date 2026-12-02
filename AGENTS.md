# Runehive: instructions for coding agents

Runehive builds autonomous agents that learn to play a private LostCity Revision 274 world through experience, plus a web Control Center to inspect them. Read [README.md](README.md) for the overview and [project goals](docs/project-goals.md) for goals and non-goals. The planning docs are a work in progress and describe intent, not final specifications.

## Where to look first

1. [docs/roadmap.md](docs/roadmap.md), the [milestone brief](docs/milestones/) for your task, and the [plans](docs/plans/README.md) it lists with their status. A plan may revisit finished work.
2. [docs/README.md](docs/README.md) for the relevant system doc, guide, or UI design.

## Ground rules

- **Ordinary player only.** Agents connect through the game protocol like any player. No teleporting, item grants, or direct game-state edits. Keep the LostCity server vanilla: never modify its source to make the client work, and change server configuration only with explicit owner approval. **One owner-approved exception, debugging only ([decision 0016](docs/decisions/0016-debug-item-grants.md)):** a dedicated `runehive` dev account may give items to a test character, and only when the host starts the bot with an explicit dev flag. Agents never get this capability, and the character being tested stays an ordinary player. If compatibility requires a server change, stop and discuss it with the owner. Normal upstream-generated runtime state is not a server modification.
- **Discover the world through play.** Do not preload or inject maps, unseen terrain, place names, points of interest, wiki data, or mechanics into agent knowledge. Agents chart ordinary observations and may share evidence-backed discoveries. Internal client assets must not reveal unexplored information to agents or the website; see [the discovered-map design](docs/system/discovered-map.md).
- **Illustrative examples in the docs are not game facts.** Coordinates, prices, and quest requirements in the system docs are placeholders.
- **One LostCity server at a time.** Never start a second server, even in a sandbox or container that mounts the same checkout. Run `npm run runehive -- status` first and start only when it reports `stopped`. All clients connect to that one server. See [decision 0008](docs/decisions/0008-one-lostcity-server-at-a-time.md).
- **`lostcity/` is a Git-ignored upstream checkout.** Read it for reference. Never commit it, and never overwrite checkouts that have local work.
- **Keep nudges advisory.** Human text is untrusted input and never gets automatic execution authority.
- **Store explicit decision records**, not hidden reasoning.
- **Thin vertical slices** beat many unfinished modules.
- **Treat the docs as intent, not immutable requirements.** Flag assumptions, risks, and better alternatives.
- **Check current upstream LostCity and Revision 274 compatibility before building on earlier research.** Prove a normal external player session first.
- **Keep observations, interpretations, hypotheses, and verified facts separate**, with evidence and revision context. The actual game is ground truth.

## Layout

`packages/headless-client`, `packages/agent-runtime`, `apps/control-center`, `tools/` (CLI and source manifest), `tests/`. See the [repository guide](docs/guides/repository-guide.md).

## Commands

- `npm run runehive -- init` fetches the pinned LostCity sources.
- `npm start`, `npm run runehive -- status`, and `npm stop` start, check, and stop the local services (LostCity for now) in the background.
- `npm install` installs dev tooling and the Git hooks.
- `npm run check` runs lint, formatting, and tests. It must pass before any commit or push.
- `npm test` runs only the automated suite (Node.js 24+ and Git only).
- `npm run docs:sync` regenerates the status charts from front matter. Edit milestone and plan front matter, never the generated sections.

## Standards

Read the [standards](docs/standards/README.md) before you write code, commit, add tests, or change docs:

- [Code](docs/standards/development-practices.md)
- [Git workflow](docs/standards/git-workflow.md)
- [Testing and verification](docs/standards/testing-and-verification.md)
- [Configuration and secrets](docs/standards/configuration-and-secrets.md)
- [Logging and errors](docs/standards/logging-and-errors.md)
- [Data boundaries and storage](docs/standards/data-boundaries.md)
- [Dependencies](docs/standards/dependencies.md)
- [Naming and exports](docs/standards/naming-and-exports.md)
- [Time, IDs, and determinism](docs/standards/time-ids-determinism.md)
- [LLM usage for game agents](docs/standards/llm-usage.md) (to be determined: do not add model calls yet)
- [Documentation](docs/standards/documentation.md)

Read [decisions](docs/decisions/README.md) before reversing a past choice.
- [AI-assisted development](docs/standards/ai-assisted-development.md)

## Sub-agents

Coding agents may delegate work to sub-agents at their own discretion—for parallel research, isolated tasks, background jobs, or anything else that benefits from delegation. No separate authorization is needed per task.
