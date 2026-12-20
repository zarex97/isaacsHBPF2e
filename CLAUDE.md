# isaacsHBPF2e

## Agent skills

### Issue tracker

Issues live as GitHub issues in `zarex97/isaacsHBPF2e`, via the `gh` CLI. See `Docs/agents/issue-tracker.md`.

### Triage labels

The five canonical roles, each label string equal to its name. See `Docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `CONTEXT.md` plus `Docs/adr/` at the repo root. See `Docs/agents/domain.md`.

### Cloud sessions

In a Claude Code cloud session (a Linux container, repos in `/home/user`), read `Docs/agents/cloud.md` first.
The session attaches four repositories: this one, `isaacs-pf2e-automation`, `foundryVTT_copy` and `pf-worlds`.
`pf-up`, then `npm run live`, then `node build/world.mjs up` bring world `pf` up in headless Chromium.
`world.mjs eval` and `build/aim.mjs` stand in for the extension. GitNexus starts with no index, so bootstrap
it with `npx -y gitnexus@latest analyze --index-only`. `gh issue` and `gh pr` answer 403 there, so use
`gh api` instead.

## Working method

### Refresh the graph before reading code

Run `node .gitnexus/run.cjs analyze --index-only` **at the start of a session**, before the first
`impact`, `context` or `query`, and again whenever a tool reports the index stale. It is a few seconds
incrementally. An index left behind answers about code that no longer exists — a blast radius was once
reported from an index twenty-seven commits back — and a stale answer is worse than no answer, because
it looks like one.

Then the generated rules below: `impact` before editing, `detect_changes` before committing. Use them
to say what a change reaches, and to say plainly whether anything that worked has stopped working.

### Automating a rule

Start from its precedents: the `precedent` skill tags each clause from the automation's
`Docs/patterns.md` and names the clauses and modules, in either repo, that already do the same thing,
before any code is read.

### Verifying a clause

Driven live, in world `pf`, through the **Claude-in-Chrome extension** on the profile signed in as
`zarexlibertad@gmail.com` — not a browser a script started, which has no extension in it. The reasoning
behind the driver is `Docs/adr/0003-live-verification-runs-through-the-browser-extension.md`. In a cloud
session, which has no extension, the driver is headless Chromium through `build/world.mjs` and
`build/aim.mjs` (`Docs/adr/0007-cloud-sessions-drive-through-headless-chromium.md`). The rig, the
traps and what a ✅ owes moved to the automation repo, which both modules share:

@../isaacs-pf2e-automation/Docs/tools/live-verification.md

@../isaacs-pf2e-automation/Docs/tools/foundry-traps.md

## Sibling repo: Isaac's PF2e Automation

`../isaacs-pf2e-automation` (`zarex97/isaacs-pf2e-automation`) — area targeting, the cast, damage, check,
reroll, preparation and detection pipelines, and the frequency fixes, as a module of their own. This module
requires it (`module.json`, `compatibility.minimum`) and builds every class on it
(`Docs/adr/0005-generic-automation-lives-in-isaacs-pf2e-automation.md`).

- **One door.** Nothing here imports from the automation or reads its API; everything goes through
  `scripts/automation.mjs`, whose names are lazy facades over the published API. `build/test-riders.mjs`
  fails on a second door, and on any `wrap()` in this repo: the automation owns every wrap, and the classes
  register stages.
- **This module starts on the automation's `init` hook**, not on `init`, so the API is always there.
- **The Simulator** (balance) is the automation's `sim/`; this repo holds each class's spec in `sim/` (ADR 0008).
  `npm run sim` writes `Docs/sim/<class>.md`; `npm run check:sim` builds every spec against `content/`. See
  `Docs/simulator.md`. `sim/engine.mjs` is the specs' one door to the engine. Designing or adjusting a
  feature: the automation's `Docs/agents/designing-with-the-simulator.md`.
- **A new API starts in the automation.** Its contract is `Docs/api.md` there; release it, then raise
  `compatibility.minimum` here and use it. CI tests these classes against that tag; locally the tests use
  the sibling checkout (or `AUTOMATION_PATH`).

@../isaacs-pf2e-automation/Docs/api.md

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **isaacsHBPF2e** (3132 symbols, 6461 relationships, 209 execution flows).

> Index stale? Run `node .gitnexus/run.cjs analyze --index-only` from the project root — it auto-selects an available runner. No `.gitnexus/run.cjs` yet? Bootstrap with `npx`, `bunx`, or `pnpm dlx` — e.g. `bunx gitnexus@latest analyze` (npm 11 npx crash; #1939).

## Always Do

- **MUST run impact before editing.** Use `impact({target: "symbolName", direction: "upstream"})` or `node .gitnexus/run.cjs impact "symbolName" --direction upstream --repo .`; report callers, processes, and risk. Never substitute grep for graph analysis.
- **MUST analyze graph changes before committing.** Use `detect_changes({scope: "all"})` (MCP) or `node .gitnexus/run.cjs detect-changes --scope all --repo .` (CLI fallback). `partial: true` or `truncated: true` is not a clean check — a zero means unseen, not unaffected; re-run it. For regression review: `detect_changes({scope: "compare", base_ref: "main"})` or `node .gitnexus/run.cjs detect-changes --scope compare --base-ref "main" --repo .`.
- MUST warn on HIGH/CRITICAL `risk` pre-edit; never use `riskSharedAxes` to waive a HIGH/CRITICAL `risk` warning. Compare File/symbol: MCP File omits axes; Graph-RAG expands File.
- **MUST treat `risk: UNKNOWN` as unresolved, not as low.** An empty caller set is not evidence the symbol is unused — it can also mean the callers are not resolvable by the index (plain-object property access, dynamic dispatch, cross-language calls). `impact` pairs `UNKNOWN` with a `riskNote` saying so. Confirm with a text search before treating the symbol as safe to change or delete; do not proceed on the strength of a zero.
- **MUST use `query({search_query: "concept"})` for concepts/flows, `context({name: "symbolName"})` for a named symbol, or `impact` for blast radius, on read-only callers, dependencies, imports, or execution flow.** Graph first; text search only for empty/`UNKNOWN`/literals.
- For security review, `explain({target: "fileOrSymbol"})` lists taint findings (source→sink flows; needs `analyze --pdg`).

## Never Do

- NEVER edit a function, class, or method before MCP/CLI impact analysis.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis, and never read `UNKNOWN` as an all-clear — it means the walk could not answer, which is the one verdict that requires confirming by other means.
- NEVER rename symbols with find-and-replace — use `rename` which understands the call graph.
- NEVER commit before MCP/CLI graph change analysis.

## Resources

| Resource | Use for |
| --- | --- |
| `gitnexus://repo/isaacsHBPF2e/context` | Codebase overview, check index freshness |
| `gitnexus://repo/isaacsHBPF2e/clusters` | All functional areas |
| `gitnexus://repo/isaacsHBPF2e/processes` | All execution flows |
| `gitnexus://repo/isaacsHBPF2e/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
| --- | --- |
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->
