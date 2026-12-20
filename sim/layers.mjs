/**
 * The four homebrew classes in three layers (the automation's sim/layers.mjs): their numbers alone, with class features, and whole.
 *
 *   npm run sim (there) -- ../isaacsHBPF2e/sim/layers.mjs --layers --out report/layers.md --json report/layers.json
 */
import * as E from "./engine.mjs";
import * as assimilator from "./assimilator.mjs";
import * as saint from "./saint.mjs";
import * as soulbound from "./soulbound.mjs";
import * as stargazer from "./stargazer.mjs";

export const { meta, build } = E.layerSpec?.([saint, soulbound, stargazer, assimilator]) ?? {};
