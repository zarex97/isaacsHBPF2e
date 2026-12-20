/** What the Saint loses without two of its features at once (wrap.mjs, pairs): its five dearest that do not hold one another: Second Cloth Technique is a Technique, and the Sky takes the feats at 12th and 20th with it. */
import * as mod from "../saint.mjs";
import { meta as alone } from "./saint.mjs";
import { pairs, removals } from "./wrap.mjs";

export const { meta, build } = removals(mod, pairs(alone.without, "aries", ["a favourable Sky", "every Technique", "Star Guard", "rise (4)", "saints-vow (1)"]));
