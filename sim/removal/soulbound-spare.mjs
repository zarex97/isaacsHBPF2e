/** Competition in the Soulbound (wrap.mjs, spares): a spare action a turn for its Kidō and Sōkotsu, with and without the release and Flash Step. */
import * as mod from "../soulbound.mjs";
import { meta as alone } from "./soulbound.mjs";
import { removals, spares } from "./wrap.mjs";

const KIDO = ["Shō", "Sai", "Sōren", "Kin", "Kurohitsugi", "Byakurai", "Shakkahō", "Sōkotsu"];
const kido = (a) => KIDO.some((n) => String(a.feature ?? a.name).startsWith(n));
export const { meta, build } = removals(mod, spares(alone.without, "zangetsu", [["Kidō and Sōkotsu", kido, ["any release", "Flash Step"]]]));
