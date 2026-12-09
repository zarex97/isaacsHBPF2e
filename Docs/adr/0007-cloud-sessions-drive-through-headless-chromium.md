# Cloud sessions drive through headless Chromium

In a Claude Code cloud session, world `pf` is driven through **Playwright's headless Chromium over CDP**:
`build/world.mjs` launches, joins and evaluates, and `build/aim.mjs` aims. The extension stays the primary
driver on the PC (ADR-0003). This adds a third driver for a place the other two cannot reach. It does not
replace either.

## Why

A cloud session is a container with no display, no user's Chrome and no extension, so ADR-0003's driver
cannot exist there. chrome-devtools MCP is not configured there either, and it cannot aim. What *can* aim
from a script is CDP's `Input.dispatchMouseEvent`: the page receives trusted pointer input through
Chrome's own pipeline, headless included. That is why `aim.mjs` was written for the VPS, and it works in
the container unchanged.

FGT_FVTT_v2 runs the same environment and showed that the container can carry a licensed Foundry, a world
moved through a private repo, and a headless browser rendering WebGL in SwiftShader.

## Consequences

- **A cloud drive is a drive.** live-verification.md §5 applies as written, controls included. The Evidence
  cell says the drive was made in the cloud.
- **Aiming goes through `aim.mjs` only.** The synthetic-`PointerEvent` route of §10 is for a page with no
  CDP client. In the cloud there always is one.
- **The world is a copy.** `pf-worlds` carries world `pf` as an archive, and nothing merges it with the PC's
  or the VPS's copy. Fixtures created in a session reach the PC only through `pf-world push` and a merge.
- **One licence is shared by four places**: the PC, the VPS, FGT's cloud sessions and this repo's. Starting
  one means stopping the others.
