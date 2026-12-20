/** What the Soulbound loses without each of its feats and main features (wrap.mjs): Zangetsu, the default, and Antithesis, the strongest. */
import * as mod from "../soulbound.mjs";
import { defaultsFor } from "../soulbound/core.mjs";
import { act, feats, removals } from "./wrap.mjs";

const KIDO = ["Shō", "Sai", "Sōren", "Kin", "Kurohitsugi", "Byakurai", "Shakkahō"];
const release = { cut: ["release"], ...act("Release", "Full Release", "Final Release") };
const full = act("Full Release", "Final Release");
export const { meta, build } = removals(mod, {
    zangetsu: {
        ...feats(defaultsFor("soul-reaper")),
        "any release": release, "Full Release": full, "Rising Pressure": { cut: ["rising-pressure"] }, "Full Release's fear": { cut: ["pressure"] },
        "Flash Step": act("Flash Step"), "Greater Flash Step": { cut: ["greater-flash-step"] },
        "Getsuga Tenshō": act("Getsuga"), Sōkotsu: act("Sōkotsu"), "every Kidō": act(...KIDO), "every Kidō and Sōkotsu": act(...KIDO, "Sōkotsu"),
    },
    antithesis: { "any release": release, "Full Release": full, "Licht Regen": act("Licht Regen") },
});
