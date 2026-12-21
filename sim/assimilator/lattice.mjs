/**
 * The Lattice: what an Assimilator has eaten, at what Depth (guide §3.1, §4.4–4.6). A Subclass is the Instinct, and
 * the Instinct is the colour with the most Mass (§4.5), so each colour's Build puts its Mass mostly there. This file
 * says how, from the written rules alone — there are no community guides for a homebrew class:
 *
 * - **Deep, not wide** (§3.1 "wide or deep, asked once per track"): every Instinct clause keys off Depth (§1.4), so
 *   the default fills each Substrate to the Depth cap before starting the next, in the colour's priority order. The
 *   other answer, `wide` (no Substrate past Depth 2 until every listed one has Depth 1), is the Mass split's Swap.
 * - **The colour's own two gems and two metals first**, the damage-dealing one of each first where the colour has one;
 *   then a **splash** of another colour's gem or metal, the third position in each track, which is a Slot of its own
 *   (`meta.slots[7]` for gems, `[11]` for metals): every gem or metal is measured there as a Swap.
 * - The three §9 builds are the anchors: the Furnace (Red: Ruby, Garnet, Carnelian / Iron, Copper), the Wall (Gray:
 *   Moonstone, Diamond, Hematite / Steel, Chromium) and the Thing in the Dark (Black: Onyx, Amethyst, Jet / Lead,
 *   Nickel). The other six follow the same shape.
 * - The Instinct must stay dominant: a splash that would outweigh the colour is fed less (a tie is the player's, §4.5).
 * - **Perfect Organism** (20th): "every bound Substrate counts as being at least at Depth 2", so breadth is worth the most.
 *   The Build then holds every Substrate it has Mass for at paid Depth 1 — in priority order, then every other one —
 *   and puts what Mass is left into its own colour, so the Instinct holds.
 */
import { COLOURS, instinctOf, substrates } from "./content.mjs";

/**
 * Per colour: gem and metal priorities (own colour first, then the default splash), Deep Vein's Substrate, Gold's and
 * Gilded Core's choice order, Electrum's second colour, and the second clause Two Instincts takes. Reasons, briefly:
 * Red follows the Furnace; Gold amplifies Ruby, its best damage; Orange's Reservoir and Kinetic Spurs move and hit;
 * Blue's Sapphire is its damage and Cobalt its ranged Strike; Purple's Amethyst bites and Nickel grows a Gland; Green
 * eats Emerald and Jade, metals Chromium and Zinc; Black follows the Thing in the Dark; White has no damage of its own
 * (§4.5: its clause needs a Mutation that deals damage) so Ruby is its second gem; Gray follows the Wall, with
 * Citrine's rerolls third (+2 over Hematite in its Swaps).
 */
export const PLANS = {
    red: { gems: ["ruby", "garnet", "carnelian"], metals: ["iron", "copper", "steel"], second: "black" },
    gold: { gems: ["topaz", "citrine", "ruby"], metals: ["gold", "electrum", "iron"], second: "red", electrum: "red" },
    orange: { gems: ["carnelian", "amber", "ruby"], metals: ["mercury", "bronze", "iron"], second: "red" },
    blue: { gems: ["sapphire", "lapis-lazuli", "ruby"], metals: ["cobalt", "tin", "iron"], second: "red" },
    purple: { gems: ["amethyst", "quartz", "ruby"], metals: ["nickel", "platinum", "iron"], second: "red" },
    green: { gems: ["emerald", "jade", "ruby"], metals: ["chromium", "zinc", "iron"], second: "red" },
    black: { gems: ["onyx", "amethyst", "jet"], metals: ["lead", "nickel", "manganese"], second: "red" },
    white: { gems: ["diamond", "ruby", "pearl"], metals: ["magnesium", "aluminium", "iron"], second: "green" },
    gray: { gems: ["moonstone", "diamond", "citrine"], metals: ["steel", "chromium", "silver"], second: "green" },
};
for (const [c, p] of Object.entries(PLANS)) {
    p.vein ??= p.gems[0];
    // Gold's choice and Gilded Core's: the damage dealers first.
    p.amplify ??= [...p.gems, ...p.metals];
    if (c === "gold") p.amplify = ["ruby", "iron", "topaz", "citrine"];
}

/** After the three positions, Mass left over goes on in this order: damage on a Strike first, then defence (§1.5). */
const FILL = {
    gem: ["ruby", "garnet", "amethyst", "sapphire", "jet", "carnelian", "topaz", "emerald", "jade", "hematite", "moonstone", "diamond", "onyx", "pearl", "amber", "quartz", "citrine", "lapis-lazuli"],
    metal: ["iron", "steel", "copper", "mercury", "manganese", "chromium", "zinc", "bronze", "cobalt", "silver", "nickel", "lead", "platinum", "gold", "electrum", "magnesium", "aluminium", "tin"],
};

/** Every gem and every metal, for the splash Slots' alternatives. */
export const ALL = () => {
    const subs = Object.values(substrates());
    return { gems: subs.filter((s) => s.kind === "gem").map((s) => s.slug).sort(), metals: subs.filter((s) => s.kind === "metal").map((s) => s.slug).sort() };
};

/**
 * The paid Lattice: `{ paid: { slug: depth }, instinct, totals }`.
 *   mass        { gem, metal, depthCap, merged }
 *   mode        "deep" | "wide"
 *   splash      { gem, metal } — a Substrate for the third position of each track (Slots 7 and 11)
 *   vein        Deep Vein's Substrate may go one past the cap (max 4); `fifth` one to Depth 5 (Fifth Depth)
 *   perfect     Perfect Organism: breadth, after the first `core` of each track are filled to the cap
 */
export function lattice(colour, mass, { mode = "deep", splash = {}, vein = false, fifth = false, perfect = false, core = 0 } = {}) {
    const plan = PLANS[colour];
    const subs = substrates();
    const listFor = (kind) => {
        const own = (kind === "gem" ? plan.gems : plan.metals).slice(0, 2);
        const third = splash[kind] ?? (kind === "gem" ? plan.gems : plan.metals)[2];
        return [...new Set([...own, third, ...FILL[kind]])].filter((s) => subs[s]?.kind === kind);
    };
    const paid = {};
    const pools = mass.merged ? { all: mass.gem + mass.metal } : { gem: mass.gem, metal: mass.metal };
    const pool = (kind) => (mass.merged ? "all" : kind);
    const cap = mass.depthCap;
    const capOf = (slug) => {
        if (fifth && slug === plan.vein) return 5;
        if (vein && slug === plan.vein) return Math.min(4, cap + 1);
        return mode === "wide" ? Math.min(cap, 2) : cap;
    };

    if (perfect) {
        // Breadth: every Substrate at paid Depth 1, own colour's first, then the rest; leftover deepens the colour.
        const order = (kind) => [...listFor(kind), ...Object.values(subs).filter((s) => s.kind === kind && s.colour === colour).map((s) => s.slug),
            ...Object.values(subs).filter((s) => s.kind === kind).map((s) => s.slug)];
        for (const kind of ["gem", "metal"]) for (const slug of listFor(kind).slice(0, core)) {
            const d = Math.min(capOf(slug), pools[pool(kind)]);
            if (d <= 0) break;
            paid[slug] = d;
            pools[pool(kind)] -= d;
        }
        for (const kind of ["gem", "metal"]) {
            for (const slug of new Set(order(kind))) {
                if (pools[pool(kind)] <= 0) break;
                if (paid[slug]) continue;
                paid[slug] = 1;
                pools[pool(kind)] -= 1;
            }
        }
        for (const kind of ["gem", "metal"]) {
            for (const slug of listFor(kind).filter((s) => subs[s].colour === colour)) {
                const add = Math.min(pools[pool(kind)], capOf(slug) - paid[slug]);
                if (add > 0) {
                    paid[slug] += add;
                    pools[pool(kind)] -= add;
                }
            }
        }
    } else if (mode === "wide") {
        for (const kind of ["gem", "metal"]) {
            const list = listFor(kind);
            for (let depth = 1; depth <= cap; depth++) {
                for (const slug of list) {
                    if (pools[pool(kind)] <= 0 || (paid[slug] ?? 0) >= capOf(slug) || (paid[slug] ?? 0) !== depth - 1) continue;
                    paid[slug] = depth;
                    pools[pool(kind)] -= 1;
                }
            }
        }
    } else {
        for (const kind of ["gem", "metal"]) {
            for (const slug of listFor(kind)) {
                const d = Math.min(capOf(slug), pools[pool(kind)]);
                if (d <= 0) break;
                paid[slug] = d;
                pools[pool(kind)] -= d;
            }
        }
    }

    // The Instinct must stay the colour's: feed a splash that would outweigh it less.
    for (let guard = 0; guard < 40; guard++) {
        const { instinct, totals } = instinctOf(paid, colour);
        if (instinct === colour) return { paid, instinct, totals, unspent: pools };
        const over = Object.keys(paid).filter((s) => subs[s].colour === instinct).sort((a, b) => paid[a] - paid[b])[0];
        if (--paid[over] <= 0) delete paid[over];
    }
    throw new Error(`No Lattice keeps ${colour} the Instinct`);
}

/** Bound Substrates per colour — a count, not Mass (Orange's Speed, Green's fast healing); Electrum also its second colour. */
export function colourCounts(depths, electrumColour = null) {
    const counts = Object.fromEntries(COLOURS.map((c) => [c, 0]));
    for (const [slug, d] of Object.entries(depths)) {
        if (!(d > 0)) continue;
        counts[substrates()[slug].colour] += 1;
        if (slug === "electrum" && electrumColour && electrumColour !== "gold") counts[electrumColour] += 1;
    }
    return counts;
}
