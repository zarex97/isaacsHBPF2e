/** Competition in the Stargazer (wrap.mjs, spares): two spare actions a turn for its cantrips (each costs two), with and without the features whose overlap with them is past its margin. */
import * as mod from "../stargazer.mjs";
import { meta as alone } from "./stargazer.mjs";
import { removals, spares } from "./wrap.mjs";

const cantrips = (a) => ["Telekinetic Projectile", "Daze"].some((n) => String(a.feature ?? a.name).startsWith(n));
export const { meta, build } = removals(mod, spares(alone.without, "broken-thread", [["the cantrips", cantrips, ["every Augury", "Fortune's Thread"], 2]]));
