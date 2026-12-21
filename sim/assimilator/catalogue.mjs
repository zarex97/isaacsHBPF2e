/**
 * The Assimilator's Catalogue (the automation's ADR 0012): every class feature, Mutation action, class feat,
 * Substrate and Bond in `content/assimilator-*`, each with a verdict. The feat compiler reads almost nothing here —
 * the class's rules are Depth-gated predicates and flags — so every entry carries a hand verdict: modelled (the
 * spec's code plays it; `PARTIAL` says what it leaves out), Inert (nothing to play against the benchmark, with the
 * reason) or Unmodelled (with the reason). `build/check-sim-spec.mjs` fails on an entry with no verdict.
 */
import { slimItem } from "../engine.mjs";
import { itemsUnder } from "../content.mjs";
import { depthLevel, substrates } from "./content.mjs";
import { grantDepth } from "./rules.mjs";

const base = (ref) => ref.split("/").pop();

/** Where a Mutation action comes from: the Depth of the Substrate (or Aberration) that grants it, as a level. */
function mutationLevel(name) {
    for (const sub of Object.values(substrates())) {
        const d = grantDepth(sub.rules, name);
        if (d) return depthLevel(d);
    }
    return 1;
}

let ENTRIES = null;
/** `[{ slug, kind, level, item }]`, the snapshot's shape (`slimItem`). */
export function entries() {
    if (ENTRIES) return ENTRIES;
    const out = [];
    for (const { ref, item } of itemsUnder("assimilator-class-features")) {
        const slug = base(ref);
        const it = { ...slimItem(item), slug };
        let level = item.system?.level?.value ?? null;
        if (ref.includes("/mutations/")) level = mutationLevel(item.name);
        if (ref.includes("/bonds/")) level = depthLevel(2);
        out.push({ slug, kind: "feature", level: level || 1, item: it });
    }
    for (const { ref, item } of itemsUnder("assimilator-feats")) out.push({ slug: base(ref), kind: "feat", level: item.system.level.value, item: { ...slimItem(item), slug: base(ref) } });
    for (const { ref, item } of itemsUnder("assimilator-substrates")) out.push({ slug: base(ref), kind: "substrate", level: 1, item: { ...slimItem(item), slug: base(ref) } });
    for (const { ref, item } of itemsUnder("assimilator-bonds")) out.push({ slug: base(ref), kind: "bond", level: depthLevel(2), item: { ...slimItem(item), slug: base(ref) } });
    ENTRIES = out;
    return out;
}

/** A spec's marks from a compact table, a slug's first verdict kept (the automation's `catalogueMarks`). */
function marksFrom(table) {
    const out = {};
    for (const status of ["modelled", "inert", "unmodelled"]) {
        for (const [reason, slugs] of Object.entries(table[status] ?? {})) {
            for (const slug of slugs) out[slug] ??= { status, ...(reason !== "-" ? { reason } : {}) };
        }
    }
    return out;
}

export const MARKS = marksFrom({
    modelled: {
        "-": [
            // Features
            "the-carapace", "living-plate", "carapace-block", "assimilation", "instinct", "growth-3rd", "growth-14th",
            "first-bond", "second-bond", "third-bond", "fourth-bond", "fifth-bond", "second-skin", "third-skin", "fourth-skin",
            "carapace-expertise", "carapace-mastery", "assimilation-expertise", "assimilation-mastery", "shell-mastery",
            "symbiotic-reflex", "living-weapon", "apotheosis", "manifest-the-apotheosis", "study", "ignite-the-solar-core",
            // Mutation actions
            "aberrant-gland", "amorphous", "carrion-harvest", "discharge", "draw-on-the-reservoir", "flare", "gilded-apotheosis",
            "healing-flare", "pass-through", "reactive-evolution",
            // Feats
            "second-stomach", "iron-gullet", "corrosive-bite", "grasping-plates", "reach-of-the-thing", "devour", "plated-guard", "spit",
            "additional-bond", "barbed-growth", "deep-vein", "twin-maw", "instinctive-surge", "mass-growth", "bonded-deep",
            "two-instincts", "rampart", "consume-the-fallen", "greater-bond", "greater-mass-growth", "living-fortress",
            "perfect-adaptation", "apex-predator", "unbreakable-shell", "chimeric-frame", "legendary-mass", "instinct-fusion",
            "apex-growth", "second-hunger", "devouring-plate", "fifth-depth", "perfect-organism", "omnivore", "eat-the-world",
            // Substrates
            "ruby", "garnet", "iron", "copper", "topaz", "gold", "electrum", "carnelian", "amber", "mercury", "bronze",
            "sapphire", "cobalt", "amethyst", "nickel", "quartz", "platinum", "emerald", "jade", "chromium", "zinc", "jet",
            "manganese", "lead", "diamond", "magnesium", "aluminium", "moonstone", "hematite", "steel",
            // Bonds
            "adamant-shell", "molten-carapace", "solar-core", "living-flame", "exsanguinary", "hammerform", "cold-reading",
            "chitin-bloom", "rime-flow", "runaway-growth", "chimera", "transmutation", "lightning-lash", "blackfire",
            // `growths.mjs`: resistances, dice, conditions, darkness, the Channel's shapes, the Battle Frame
            "alien-physiology", "cleansing-tide", "clear-tide", "purify", "shed-skin", "pearl", "cleansing-light", "silver", "reapers-edge", "conduction", "rot",
            "imperial-strike", "crowned-fortune", "gilded-chance", "turn-of-fortune", "citrine", "frame-rush", "forked-channel", "storm-channel", "storm-battery",
            "prism-counteract", "prism-reflection", "null-field", "null-shroud", "shadow-mantle", "onyx", "blind-hunter", "sympathetic-growth", "wall-of-me",
            "the-thing-that-wears-you", "mindstorm", "quicksilver-gait", "second-heart", "living-armour", "shift-tissue", "immune-system", "tin", "lapis-lazuli", "assimilate",
        ],
    },
    inert: {
        "an activity of 10 minutes or of daily preparations: a Build's Lattice is fixed for the day": ["feed", "shed", "deep-feeding", "regurgitate"],
        "a minute's activity: nothing in a fight": ["digest"],
        "drains a dying creature: the benchmark's creatures die at 0 Hit Points": ["exsanguinate"],
        "flight, a climb or a burrow: the grid has no height": ["ascendant-flight", "hollow-flight", "burrower", "ascension"],
        "a teleport inside your own 20 feet of darkness: a Stride goes as far": ["shadow-step"],
        "information only: the policy already reads the creature": ["reading-eye", "taste-for-it", "lay-bare"],
        "objects' Hardness and forced movement: the benchmark has no objects, and a Shove is never the better maneuver": ["siege-frame"],
        "keeps an Assimilate from a past day, which a simulated day does not know": ["total-assimilation"],
        "lifts Pass Through's once a round: the reaction is still one a round": ["impossible-body"],
        "a Mutation at Depth 1 for an ally: every Depth 1 that touches a Strike is worded for an unarmed one": ["shared-symbiosis"],
    },
});

/** What a modelled entry leaves out, for the Build's coverage. */
export const PARTIAL = {
    "living-plate": "property runes",
    apotheosis: "the Carapace unbreakable only by physical damage is read as unbreakable",
    "eat-the-world": "the item's ability (the 4 Mass is modelled)",
    jet: "no resurrection below 6th rank",
    manganese: "resistances lowered for the Assimilator's own damage only; objects' item penalty",
    iron: "the shove trait",
    carnelian: "Depth 4's free Stride is taken only once the creature struck is down",
    bronze: "improvised weapons; Depth 4's Stride only once the creature struck is down",
    quartz: "Quartz Charge only from a spell attack that misses or a counteract",
    citrine: "its dice are not credited to it: their worth shows in the fights' results",
    onyx: "darkness read as concealment for its maker; who has darkvision is not read",
    "lapis-lazuli": "Depths 3 and 4: what they tell, the policy already reads",
    pearl: "afflictions' stages and Depth 4's counteract",
    tin: "sensing magic and tracking",
    platinum: "breathing; flight",
    chromium: "self-repair by the hour; Depth 4's Hardness kept",
    emerald: "regrowing a part; stabilising",
    aluminium: "falling, Leaping, flight",
    magnesium: "light; saves against visual effects",
    gold: "Depth 2's choice at each encounter is the day's choice",
    electrum: "standing in for a Bond's Substrate: the first preferred Bond it completes",
    nickel: "Depth 3's re-roll; the Mode and the Organ (no use on the line)",
    mercury: "Squeezing",
    copper: "Depth 4's reach to 'any creature touching the same surface' is read as one adjacent creature, at half",
    amethyst: "telepathy",
    zinc: "the type chosen at daily preparations is fire",
    blackfire: "the darkness it sheds",
};
