/** Competition in the Saint (wrap.mjs, spares): a spare action a turn for Aries' Techniques, with and without Saint's Vow and Rise. */
import * as mod from "../saint.mjs";
import { meta as alone } from "./saint.mjs";
import { removals, spares } from "./wrap.mjs";

export const { meta, build } = removals(mod, spares(alone.without, "aries", [["the Techniques", (a) => !!a.technique, ["saints-vow (1)", "rise (4)"]]]));
