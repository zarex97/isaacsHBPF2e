/** What the Saint loses without each of its feats and main features (wrap.mjs): Aries, the default, and Leo and Libra, the strongest. */
import * as mod from "../saint.mjs";
import { act, feats, removals } from "./wrap.mjs";

// The sky never favours the Cloth: no boon, and none of the feats that lend one.
const sky = { cut: ["sky"], slots: [12, 20], credits: ["Sky:"] };
const techniques = { actions: (a) => !!a.technique };
export const { meta, build } = removals(mod, {
    aries: {
        ...feats(mod.lineOf("aries")),
        "a favourable Sky": sky, "Star Guard": { cut: ["star-guard"] }, "every Technique": techniques, "Stardust Revolution": act("Stardust Revolution"), "Crystal Wall and Net": act("Crystal"),
        Arayashiki: { cut: ["arayashiki"] }, "Seventh Sense": { cut: ["seventh"] },
    },
    leo: {
        "a favourable Sky": sky, "every Technique": techniques, "Lightning Bolt": act("Lightning Bolt"), "Lightning Plasma": act("Lightning Plasma"), "the boon's extra Strikes": { cut: ["quick"] },
        "cosmo-legend (10)": { slots: [10] },
    },
    libra: { "a favourable Sky": sky, "every Technique": techniques, "its Arms": act("Libra ", "Rebound Rhythm", "The Whirling"), "Rozan Shō Ryū Ha": act("Rozan Shō"), "The Twelve Arms": act("The Twelve Arms") },
});
