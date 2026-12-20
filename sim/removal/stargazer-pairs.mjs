/** What the Stargazer loses without two of its features at once (wrap.mjs, pairs): its five dearest that do not hold one another: First Blood and Shell of Hours are Auguries, and Twin Portent is nothing without Portent. */
import * as mod from "../stargazer.mjs";
import { meta as alone } from "./stargazer.mjs";
import { pairs, removals } from "./wrap.mjs";

export const { meta, build } = removals(mod, pairs(alone.without, "broken-thread", ["every Augury", "Fortune's Thread", "Portent", "both cantrips", "two-warnings (10)"]));
