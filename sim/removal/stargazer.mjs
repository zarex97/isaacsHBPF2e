/** What the Stargazer loses without each of its feats, Auguries and main features (wrap.mjs), on the Broken Thread. */
import * as mod from "../stargazer.mjs";
import { act, feats, removals } from "./wrap.mjs";

const path = "broken-thread";
export const { meta, build } = removals(mod, {
    [path]: {
        ...feats(mod.lineOf(path)),
        Portent: { cut: ["portent"] }, "Portent and its feats (1, 2, 10.5, 20)": { cut: ["portent"], slots: [1, 2, 10.5, 20] },
        "Fortune's Thread": { cut: ["thread"] }, "Chart the Course": act("Chart the Course"), "The Last Thing You See": { cut: ["tltys"] },
        "every rewind": { cut: ["rewind"] }, "every Augury": { cut: ["auguries"] }, "the Path's rerolls": { cut: ["path"] }, "both cantrips": act("Telekinetic Projectile", "Daze"),
    },
});
