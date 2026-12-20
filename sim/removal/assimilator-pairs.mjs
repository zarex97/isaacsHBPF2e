/** What the Assimilator loses without two of its features at once (wrap.mjs, pairs): its five dearest that do not hold one another: every Substrate is the gems and the metals, and Perfect Organism is a Depth feat. */
import * as mod from "../assimilator.mjs";
import { meta as alone } from "./assimilator.mjs";
import { pairs, removals } from "./wrap.mjs";

export const { meta, build } = removals(mod, pairs(alone.without, "purple", ["every gem", "Depth feats (6, 18, 20)", "Mass feats (1, 8, 12, 16)", "every metal", "Instinct clauses"]));
