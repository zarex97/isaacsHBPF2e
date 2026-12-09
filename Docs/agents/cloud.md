# Claude Code cloud sessions

*A cloud session is a fresh, throwaway Linux container: the repositories chosen for it are cloned into
`/home/user`, everything runs as root, and nothing outside git survives the session. This is the third
place this module is worked on, beside the PC and the VPS, and world `pf` can be driven live in it.*

> The setup copies what FGT_FVTT_v2 built first for the same cloud environment (`docs/agents/cloud.md` and
> `tools/cloud/setup.sh` in `zarex97/FGT_FVTT_v2`). Its lessons are folded in below.

| | Cloud session |
|---|---|
| Repositories | `/home/user/isaacsHBPF2e`, `/home/user/isaacs-pf2e-automation`, `/home/user/foundryVTT_copy`, `/home/user/pf-worlds` |
| Foundry | the Node build in `foundryVTT_copy/app`, 14.364, on Node 24 (`/opt/node24`), port 30000 |
| Data | `/opt/fvtt/data`. The log is `/opt/fvtt/foundry.log` and the last pack build is `/opt/fvtt/build.log` |
| System and modules | pf2e 8.4.1, lib-wrapper, pf2e-toolbelt and xdy-pf2e-workbench, as on the VPS. The two repos are linked in as `isaacs-hb-pf2e` and `isaacs-pf2e-automation` |
| World | `pf`, carried in the private repo `zarex97/pf-worlds` |
| Browser | Playwright's headless Chromium, with WebGL2 in SwiftShader. CDP is on :9222 |

## One-time setup (done by the user)

1. **The setup script.** One environment is shared with FGT, and an environment holds one script: FGT's
   followed by this repo's `build/cloud/setup-pf.sh`. From Git Bash on the PC, in this repo:

   ```sh
   cat ../FGT_FVTT_v2/tools/cloud/setup.sh build/cloud/setup-pf.sh | tr -d "\r" | clip
   ```

   `tr` drops the carriage returns that the PC checkout of FGT's file carries, which bash would choke on.
   Paste the result over the environment's old script (cloud environment menu in the session's title bar
   -> Edit -> Setup script). Paste again whenever either file changes. `setup-pf.sh` also works on its
   own, in an environment that has no FGT half.
2. **The variables** are already set for FGT, and they serve this repo unchanged: `foundry_license` and the
   four `GIT_AUTHOR_*` / `GIT_COMMITTER_*` variables (see *No credit* below).
3. **Network access** must reach `foundryvtt.com`, because licence activation calls it. FGT's activations
   prove the environment already does.
4. **Repository access.** `zarex97/pf-worlds` is private and new. If the Claude GitHub App is installed on
   selected repositories only, add `pf-worlds` to them. The GitHub proxy serves a session only the
   repositories attached to it.

## Starting a session

Attach all four repositories: `isaacsHBPF2e`, `isaacs-pf2e-automation`, `foundryVTT_copy` and
`pf-worlds`. Then:

```sh
pf-up                              # build, link, pull world pf if missing, start Foundry, activate the licence
npm run live                       # start headless Chromium on :9222
node build/world.mjs up            # launch pf and join as Gamemaster; prints the §4 sanity check
```

`pf-up` exits 2 when `foundry_license` is not set, 3 when the licence did not activate, and 4 when a
repository or the pf2e system is missing. It names the missing repository.

Then drive the world:

```sh
node build/world.mjs eval "game.actors.size"
echo 'const a = game.actors.getName("ZZ Sev — Ryūjin Jakka"); return a?.items.size' | node build/world.mjs eval
node build/world.mjs shot /tmp/board.png       # then read the file to look at it
node build/aim.mjs --toward "Goblin"          # answer a standing area placement (live-verification.md §10)
node build/world.mjs confirm                   # wait for a cast's "Confirm targets" and answer it (§9)
node build/world.mjs rebuild                   # after a content change: shutdown, npm run build, launch, join
node build/world.mjs status
```

A cast awaits its own dialogs, so start it without awaiting and answer from a second call:

```sh
echo 'const s = game.actors.getName("ZZ SR — Senbonzakura").itemTypes.spell.find((x) => x.name === "Senbonzakura");
      s.spellcasting.cast(s, { message: true }); return "started"' | node build/world.mjs eval
node build/world.mjs confirm                   # prints who was caught and who was left out, then casts
```

To finish a session:

```sh
node build/world.mjs shutdown && pf-down && node build/world.mjs close   # world, Foundry, browser
```

The rig runs here as it does anywhere. `api.rig`, the ChoiceSet resolver and the `__sb.run` pattern
(live-verification.md §7) are page code, so they go through `world.mjs eval`.

## What a cloud drive proves

The same as any drive: live-verification.md §5 applies unchanged, a ✅ still needs its control, and the
Evidence cell says the drive was made in the cloud. What a container cannot give is a real pointer in a
watched window. Aiming therefore goes through `build/aim.mjs`, which sends trusted CDP input, never
through hand-placed synthetic events.

## The world travels through `pf-worlds`

A session cannot be reached from outside, so world `pf` moves as one archive, `pf.tgz` in the private
repo `zarex97/pf-worlds`, packed relative to Foundry's `Data` folder (`worlds/pf` only; the system and
modules come from the setup script and the repos). It does not merge: decide which side is
authoritative, close the world on **both** sides, then copy.

- `pf-up` pulls it when the container has no world yet. `pf-world pull` replaces it on demand and restarts
  Foundry if it is up, because setup lists a newly copied world only after a restart.
- `pf-world push` packs and pushes **the checked-out branch**. In a session that is the session's own
  branch, so the PC sees the copy only once that branch is merged into `pf-worlds`' `main`.
- Both refuse while the world is running. Return it to setup (`node build/world.mjs shutdown`) or run
  `pf-down` first. An archive over 95 MB is refused, because GitHub's file limit is 100 MB.

From the PC, in Git Bash, with Foundry closed, in a clone of `pf-worlds` (`../pf-worlds`):

```sh
D="$(cygpath -u "$LOCALAPPDATA")/FoundryVTT/Data"
# PC -> cloud
tar --force-local --owner=0 --group=0 -czf pf.tgz -C "$D" worlds/pf && git add pf.tgz && git commit -m "pf from the PC" && git push
# cloud -> PC (after merging the session's branch)
git pull && rm -rf "$D/worlds/pf" && tar --force-local -xzf pf.tgz -C "$D"
```

The first copy was pushed from the PC on 2026-12-09 (last played 2026-10-16). Neither the VPS copy nor the
PC copy merges with the cloud copy.

## One licence

The key runs one Foundry at a time, and an FGT cloud session counts too. Before `pf-up`, stop the PC's
desktop app and the VPS's `foundry` unit, and check that no FGT session is running a world. Run `pf-down`
before going back.

## No credit, and the author

A session does not read the PC's `~/.claude`. Both halves of the setup script write `~/.claude/CLAUDE.md` and
`~/.claude/settings.json` (`{"attribution":{"commit":"","pr":"","sessionUrl":false}}`) into the
container, for every repository the environment opens. The script does not cover the footer that a
session's system prompt asks for on GitHub comments and reviews. Leave that footer out by hand.

The attribution key does not choose the author. Without the environment's `GIT_AUTHOR_*` and
`GIT_COMMITTER_*` variables (zarex97, `131675618+zarex97@users.noreply.github.com`), sessions have
committed as `Claude <noreply@anthropic.com>`. Check before the first commit with `git var GIT_AUTHOR_IDENT`.

## Git and GitHub in a session

- Each repository is cloned onto the session's own branch, with **no upstream**. A bare `git pull` refuses,
  so run `git fetch origin main` and name `origin/main`.
- **`gh issue` and `gh pr` answer 403.** They use GraphQL, which the GitHub proxy refuses. `gh api` (REST)
  works: `gh api repos/zarex97/isaacsHBPF2e/issues -f title=… -f body=…`,
  `gh api repos/zarex97/isaacsHBPF2e/issues/123/comments -f body=…`, and `gh api …/pulls` for PRs.
- **Commit early.** The session's worker can restart under you, and only git is guaranteed to survive.

## Tests and the graph

- `npm test` runs on the image's Node 22, against the sibling `isaacs-pf2e-automation` at `main`. CI
  tests against the tag that `module.json` requires. To match CI, check out that tag in the sibling or set
  `AUTOMATION_PATH`. Run the suites with Foundry **and the browser** down (`pf-down`, then
  `node build/world.mjs close`): beside a live Foundry and its browsers, FGT saw tests time out on a tree
  that passed on its own.
- **Against `main`, expect drift, and expect it to hide suites.** On 2026-12-09, `main` failed two
  README-coverage rider tests and one Soulbound test (the cast-stage order, which gained the automation's
  "a cost paid as it is cast"); all three passed against `v1.7.0`. `npm test` is one `&&` chain, so the
  first failure stops it and the Soulbound, Assimilator and Stargazer suites, the build and the round-trip
  never run. Run them one by one (`npm run test:soulbound`, …) before calling anything else clean. To test
  against the tag without touching the sibling's branch:

  ```sh
  (cd ../isaacs-pf2e-automation && git fetch -q origin tag v1.7.0 && git worktree add --detach /tmp/auto-tag v1.7.0)
  AUTOMATION_PATH=/tmp/auto-tag npm run test:riders
  ```
- `npm run build` fails with EPERM while world `pf` is launched (the pack lock). `world.mjs rebuild` does
  the shutdown, build, launch and join in one go. `pf-up` skips the build when a world is running.
- **GitNexus starts empty.** `.gitnexus/` is excluded on the PC only, so a session has no index, no
  `.gitnexus/run.cjs` and no GitNexus MCP server. Bootstrap it once per session with
  `npx -y gitnexus@latest analyze --index-only`. Pass `--index-only`, or analyze rewrites the GitNexus block
  in `CLAUDE.md`. After that, the CLI forms in `CLAUDE.md` work. It takes about 15 s and can run in the
  background while `pf-up` does.
- **GitNexus has no full-text search here.** Its LadybugDB `fts` extension answers a real 404 from
  `extension.ladybugdb.com` (v0.18.1), so BM25 search is off and every command logs the warning. The graph
  (`impact`, `context`, `detect-changes`) is unaffected. `impact` on a plain CLI script such as
  `build/world.mjs` answers `UNKNOWN`; confirm its callers with a text search.

## Things that bite

- **Foundry launches a world without a licence.** The world runs server-side and `/join` even renders, but
  its socket never connects and the user list never comes. `world.mjs join` checks the root's redirect to
  `/license` and says so, instead of timing out.
- **Activation is two POSTs on one cookie session** to `/license`: `licenseKey`, then `agree=on` (the EULA
  signature, which calls Foundry's licence server). The key alone leaves the server on `/license`.
- **The world list in the world archive is the PC's.** World `pf` enables 25 modules, and the container has
  the four above plus the two repos. Foundry skips the rest; JB2A, Levels and the map packs are simply
  absent, as on the VPS. Art stored in the PC's `Data` root (maps, tokens) is not in the archive, so scenes
  draw without their backgrounds.
- **Headless renders at 1–4 FPS.** Screenshots can be stale: read the documents and the chat, not the
  picture. `aim.mjs` waits for frames between pointer steps for this reason.
- **"Confirm targets" is not there yet when you look.** Three seconds after a cast started, the
  dialog was in neither `foundry.applications.instances` nor `ui.windows`; a moment later it was. A single
  look reads as "the cast is stuck on nothing". `world.mjs confirm` polls for it (30 s by default).
- **A refused cast is silent unless you were listening.** The cast's promise resolves, no card is posted,
  and the warning that says why ("needs your spirit weapon released") is gone from `#notifications` by the
  next call. Wrap `ui.notifications.notify` (and `console.warn`/`error`) in the page before the cast and
  read the log after. Most Soulbound spirit spells need `api.release.release(actor)` first.
- **`pf-down` leaves the headless browser running** on :9222, and reports "stopped" a few seconds before
  `node main.js` has actually exited. `node build/world.mjs close` stops the browser.
- **A token's name is not its actor's.** The card for a spell cast by `ZZ K — All Kidō` spoke as
  `ZZ SR — Gates2`, the name of that actor's linked token. Read `message.actor`, not `speaker.alias`.
- **The board's art is missing and Foundry says so.** Tokens draw as the default silhouette and a yellow
  "hardware acceleration" banner covers the top of every screenshot. Both are expected here.
- **A player's view is a second browser**, with its own CDP port and profile directory, never a second tab:
  tabs share one cookie.
- **The setup script is cached** as a snapshot, rebuilt when the script changes and roughly every 7 days.
  A script that runs past about 5 minutes is not cached. The pf2e zip is 115 MB, and the whole rehearsal
  took under 2 minutes.
- **Rehearsing on the PC.** `mcr.microsoft.com/playwright:v1.57.0-noble` in Docker stands in for the
  image (`ln -s /ms-playwright /opt/pw-browsers`), with Norton's root certificate added to the container's
  store, because Norton re-signs HTTPS on the PC. A rehearsal must not activate the licence while
  another Foundry runs on it.
