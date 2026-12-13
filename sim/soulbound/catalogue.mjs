/**
 * The Soulbound's Catalogue (the automation's ADR 0012): every class feat and class feature in `content/`, each with
 * a verdict. What the spec's code plays is `HANDLES`; everything else is marked here, modelled (by the chassis or a
 * reader, not an action), Inert (nothing to play against the benchmark) or Unmodelled, each with its reason.
 *
 * `build/check-sim-spec.mjs` holds the two lists to the Builds: every handled item must be named by some Build's
 * `coverage.modelled` (or be a feat that Build was given), and every entry must have a verdict.
 */
import { itemsIn } from "../content.mjs";
import * as E from "../engine.mjs";

/** The class feats the spec plays when a Build takes them (`soulbound/core.mjs`, `feats.mjs`, the Lineage kits). */
export const PLAYED_FEATS = [
    // The Default line.
    "sheathed-draw", "pressure-flare", "reiatsu-barrier", "reactive-strike", "rising-tide", "perfected-technique",
    "instant-full-release", "reiatsu-flood", "beyond-the-blade", "final-release",
    // The rest.
    "additional-kido", "hirenkyaku-drill", "twin-fang", "guard-the-threshold", "kido-focus", "ginto-reserve", "cero-doble",
    "deep-breath", "shunpo-strike", "borrowed-nature", "cut-the-cord", "kido-combination", "pressure-crush",
    "zanjutsu-hakuda", "zanjutsu-shitonegaeshi", "zanjutsu-sokotsu", "zanjutsu-hitotsume-nadegiri", "zanjutsu-nadegiri",
    "deeper-crossing", "kido-mastery", "zanjutsu-ikkotsu", "twin-pressure", "vollstandig-endurance", "zanjutsu-zanjutsu-kendo",
    "unbroken-chain", "second-nature",
];

/** A marks table, `{ status: { reason: [slugs] } }`, as `{ slug: { status, reason } }` (the first verdict holds). */
function marksOf(table) {
    const out = {};
    for (const [status, byReason] of Object.entries(table)) {
        for (const [reason, slugs] of Object.entries(byReason)) for (const slug of slugs) out[slug] ??= { status, reason };
    }
    return out;
}

export const MARKS = marksOf({
    modelled: {
        "a proficiency step, read from the class item into the chassis": ["weapon-expertise", "weapon-mastery", "reiatsu-expertise", "reiatsu-mastery", "spirit-weave"],
        "the Reiatsu Pool's size, read from its focus cap (`core.poolSize`)": ["deepening-reserve-5", "deepening-reserve-11"],
        "the choice every Build makes: its Spirit fixes its Lineage": ["lineage", "spirit-soul-reaper", "released-form"],
        "the spirit weapon's Strikes, each Spirit's profile and forms": ["spirit-weapon"],
    },
    inert: {
        "an exploration activity: nothing in a fight": ["konso"],
        "the benchmark's creatures are neither hidden nor undetected, and Recall Knowledge is not modelled": ["spirit-sense", "pesquisa"],
        "the benchmark's creatures use no poison or disease": ["departed-flesh"],
        "the benchmark's creatures carry no effect, stance, aura or release state to counteract": ["seal-the-art", "sealing", "sklaverei", "reishi-mastery"],
        "a Step, or a creature kept from Stepping, changes nothing on the one-dimensional line (the benchmark's creatures never Step)": ["zanjutsu-footwork", "chain-anchor"],
        "Bala is already one action: two Balas for two actions are what every Hollow Build can do": ["rapid-bala"],
        "Blut is Vene every round (Arterie is inert: the benchmark's creatures resist nothing and take no cover)": ["blut-discipline"],
        "a teleport between places: nothing in a fight on the one-dimensional line": ["descorrer"],
        "Flash Step already draws no reaction, and the one-dimensional line has no spaces or terrain": ["ghost-step"],
        "the benchmark's creatures deal no spirit damage": ["segunda-piel-temprana"],
        "the benchmark's creatures never rise as undead": ["soul-sever"],
    },
    unmodelled: {
        "Recall Knowledge is not modelled": ["reader-of-threads"],
    },
});

/** Every Soulbound class feat and class feature, as the Catalogue reads it (`slimItem`), slugged by file name. */
export function catalogueItems() {
    const out = [];
    const seen = new Set();
    const add = (kind, e) => {
        if (seen.has(e.file)) throw new Error(`Two Catalogue entries named "${e.file}"`);
        seen.add(e.file);
        out.push({ slug: e.file, kind, level: e.item.system.level?.value ?? 1, item: E.slimItem(e.item) });
    };
    for (const e of itemsIn("soulbound-feats")) add("feat", e);
    // The class features: the feature items (not the actions they grant, nor Spirit Lore, a skill).
    for (const e of itemsIn("soulbound-class-features")) if (e.item.type === "feat") add("feature", e);
    return out;
}

/** Every class feature the code plays: all but the marked ones (held to the Builds by `check-sim-spec`). */
export function playedFeatures() {
    return catalogueItems().filter((e) => e.kind === "feature" && !MARKS[e.slug]).map((e) => e.slug);
}
