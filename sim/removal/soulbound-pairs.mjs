/** What the Soulbound loses without two of its features at once (wrap.mjs, pairs): its five dearest that do not hold one another: Full Release is a release, and Sōkotsu goes with the Kidō. */
import * as mod from "../soulbound.mjs";
import { meta as alone } from "./soulbound.mjs";
import { pairs, removals } from "./wrap.mjs";

export const { meta, build } = removals(mod, pairs(alone.without, "zangetsu", ["any release", "every Kidō and Sōkotsu", "reiatsu-barrier (4)", "Rising Pressure", "Flash Step"]));
