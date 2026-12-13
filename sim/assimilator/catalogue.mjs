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
            "second-stomach", "iron-gullet", "grasping-plates", "reach-of-the-thing", "devour", "plated-guard", "spit",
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
        ],
    },
    inert: {
        "its immunities (disease, drained, petrification, polymorph, precision) meet nothing the benchmark's creatures deal": ["alien-physiology"],
        "an activity of 10 minutes or of daily preparations: a Build's Lattice is fixed for the day": ["feed", "shed", "deep-feeding", "regurgitate"],
        "ends or lowers a condition: the benchmark's creatures impose none on the party": ["purify", "cleansing-tide", "clear-tide", "shed-skin", "digest", "pearl", "cleansing-light"],
        "drains a dying creature: the benchmark's creatures die at 0 Hit Points": ["exsanguinate"],
        "flight, a climb or a burrow: the one-dimensional line has no height": ["ascendant-flight", "hollow-flight", "burrower", "ascension"],
        "a teleport between dark squares: the line has no darkness": ["shadow-step"],
        "Recall Knowledge and learning a creature's defences: the benchmark's creatures hide nothing": ["reading-eye", "taste-for-it", "lapis-lazuli", "lay-bare"],
        "counteracting magic: the benchmark's creatures carry no magical effects": ["prism-counteract", "null-field", "null-shroud"],
        "the chosen type is fixed at fire, the benchmark spellcaster's: changing it changes nothing": ["shift-tissue", "immune-system"],
        "senses: every benchmark creature is seen": ["tin"],
        "against aberrations, fiends, undead and spirits, or incorporeal undead: the benchmark's creatures have no traits": ["silver", "reapers-edge"],
        "lowers resistances or picks the lower: the benchmark's creatures have none, and wear no metal armour": ["conduction", "rot"],
        "objects' Hardness and forced movement: the benchmark has no objects, and the policy does not Shove": ["siege-frame"],
        "taking a resistance, sense or movement from a corpse: the benchmark's creatures have nothing to take": ["assimilate", "total-assimilation"],
        "lifts Pass Through's once a round: the reaction is still one a round": ["impossible-body"],
    },
    unmodelled: {
        "turns a success into a critical success: the engine has no hook that changes a Strike's degree": ["imperial-strike", "crowned-fortune"],
        "a reroll or a ±5 after the die is seen: the engine's roll hook comes before the degree": ["gilded-chance", "turn-of-fortune", "citrine"],
        "the Shove, Trip or Grapple after the Strike: the door exports no check executor": ["frame-rush"],
        "two targets once a round: the Channel is one Strike": ["forked-channel"],
        "a cone of Arcane Channel Strikes for three charges: not written yet (the Reservoir is)": ["storm-channel", "storm-battery"],
        "reflecting a spell back at its caster": ["prism-reflection"],
        "magical darkness and who sees in it: the engine has no light": ["shadow-mantle", "onyx", "blind-hunter"],
        "lending a resistance or a Mutation to an ally": ["sympathetic-growth", "shared-symbiosis"],
        "standard cover from a wall: the line has no cover": ["wall-of-me"],
        "a second combatant made mid-fight: the engine's companions are fixed when the fight begins": ["the-thing-that-wears-you"],
        "stupefied, and a flat check on the next spell: the benchmark caster's spells take none": ["mindstorm"],
        "Reactive Strike on a Stride is the engine's, with no hook to waive it": ["quicksilver-gait"],
        "a save from death: the engine has no hook before a creature dies": ["second-heart"],
        "Reactive Evolution off an ally's damage": ["living-armour"],
    },
});

/** What a modelled entry leaves out, for the Build's coverage. */
export const PARTIAL = {
    "living-plate": "property runes",
    apotheosis: "the Carapace unbreakable only by physical damage is read as unbreakable",
    "eat-the-world": "the item's ability (the 4 Mass is modelled)",
    "adamant-shell": "no off-guard from flanking (the engine's flanking has no waiver)",
    jet: "temporary Hit Points on a kill; no resurrection below 6th rank",
    manganese: "resistances lowered (the benchmark has none); objects' item penalty",
    sapphire: "Depth 2's Speed −5 on a critical hit",
    ruby: "Depth 3's fire resistance 5 lower (none to lower); Depth 4's burning space",
    iron: "the Athletics bonuses and the shove trait (the policy does not Shove)",
    carnelian: "Depth 4's free Stride after a Strike",
    bronze: "improvised weapons; Depth 2's +1 to hit after a Stride; Frame Rush",
    cobalt: "+1 to counteract checks; Forked Channel",
    lead: "Depth 2's −1 to the next save; Depth 3's aura on spell DCs; Null Field",
    quartz: "Prism Counteract and Prism Reflection; Quartz Charge only from a spell attack that misses",
    platinum: "breathing; flight",
    chromium: "acid resistance (no acid in the benchmark); self-repair by the hour; Depth 4's Hardness kept",
    jade: "Depth 3's once a day is read as always; disease and enfeebled immunity",
    emerald: "regrowing a part; stabilising",
    hematite: "bleed and drained immunity; the Athletics bonus",
    diamond: "Depth 2's persistent damage reduction (the benchmark deals none)",
    aluminium: "falling, Leaping, flight",
    magnesium: "light; saves against visual effects",
    gold: "Depth 2's choice at each encounter is the day's choice",
    electrum: "standing in for a Bond's Substrate",
    nickel: "Depth 3's re-roll; the Mode and the Organ (no use on the line)",
    mercury: "Squeezing",
    copper: "Depth 4's reach to 'any creature touching the same surface' is read as one adjacent creature, at half",
    amethyst: "telepathy; confused has no effect in the engine",
    zinc: "the chosen type is fire",
    blackfire: "fire dealt as void too (nothing resists either); the darkness it sheds",
};
