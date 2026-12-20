/** What the Assimilator loses without each of its feats and main features (wrap.mjs): Purple, the default, and Red, the strongest. */
import * as mod from "../assimilator.mjs";
import { act, feats, removals } from "./wrap.mjs";

const substrates = { cut: ["substrates"] };
const instinct = { cut: ["instinct"] };
export const { meta, build } = removals(mod, {
    purple: {
        ...feats(mod.lineFor("purple")),
        "Mass feats (1, 8, 12, 16)": { slots: [1, 8, 12, 16] }, "Depth feats (6, 18, 20)": { slots: [6, 18, 20] },
        "every Substrate": substrates, "every gem": { cut: ["gems"] }, "every metal": { cut: ["metals"] }, Amethyst: { cut: ["sub:amethyst"] }, Cobalt: { cut: ["sub:cobalt"] },
        "Instinct clauses": instinct, Bonds: { cut: ["bonds"] }, "Symbiotic Reflex": { cut: ["reflex"] }, Apotheosis: { cut: ["apotheosis"] }, "Forked Channel": act("Forked Channel"),
    },
    red: { "every Substrate": substrates, "Instinct clauses": instinct, Ruby: { cut: ["sub:ruby"] }, "perfect-organism (20)": { slots: [20] } },
});
