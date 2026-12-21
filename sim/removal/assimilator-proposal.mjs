/** Proposal 1 of #355 (zarex97/isaacs-pf2e-automation): Perfect Organism lifting every bound Substrate to Depth 2 or 3 instead of to the cap, on Purple and on Red. A measured proposal, not a rule. */
import * as mod from "../assimilator.mjs";
import { removals } from "./wrap.mjs";

const lift = { "Perfect Organism to Depth 3": { cut: ["perfect-depth:3"] }, "Perfect Organism to Depth 2": { cut: ["perfect-depth:2"] } };
export const { meta, build } = removals(mod, { purple: lift, red: lift });
