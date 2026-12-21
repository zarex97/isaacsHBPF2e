/** Proposal 1 of #355 (zarex97/isaacs-pf2e-automation): Perfect Organism lifting each bound Substrate one Depth instead of to the cap, on Purple and on Red. A measured proposal, not a rule. */
import * as mod from "../assimilator.mjs";
import { removals } from "./wrap.mjs";

const step = { "Perfect Organism, one Depth": { cut: ["perfect-step"] } };
export const { meta, build } = removals(mod, { purple: step, red: step });
