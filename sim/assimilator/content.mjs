/**
 * The Assimilator's content as the Simulator reads it (ADR 0008): every Substrate, Bond, feat and feature out of
 * `content/assimilator-*`, and the few pure rules of `scripts/assimilator/engine.mjs` the spec needs without Foundry
 * (Mass by track, the Instinct as the colour with the most Mass, Hardness as the highest Substrate bonus, the clause
 * scale). Numbers are the items' own: Mass and the Depth cap from the features' `grants` flags, a Substrate's damage
 * from its rule elements, Hardness from its `hardness` ladder, Red's bonus from the Instinct effect's rules.
 */
import { item, itemsUnder, stated } from "../content.mjs";

const MOD = "isaacs-hb-pf2e";
export const COLOURS = ["red", "gold", "orange", "blue", "purple", "green", "black", "white", "gray"];

/** The class's own refs, by role. */
export const REF = {
    cls: "assimilator-class/assimilator",
    carapace: "assimilator-class-features/the-carapace",
    instinct: "assimilator-class-features/instinct",
    assimilation: "assimilator-class-features/assimilation",
    reflex: "assimilator-class-features/symbiotic-reflex",
    livingWeapon: "assimilator-class-features/living-weapon",
    apotheosis: "assimilator-class-features/apotheosis",
    alien: "assimilator-class-features/alien-physiology",
    block: "assimilator-class-features/carapace-block",
    study: "assimilator-class-features/study",
    manifest: "assimilator-class-features/manifest-the-apotheosis",
};

const flagOf = (it) => it.flags?.[MOD]?.assimilator ?? {};
export const textOfItem = (it) => String(it.system?.description?.value ?? "").replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/g, " ").replace(/\s+/g, " ");

/* ------------------------------------------------------------------------------------------------ */
/*  Substrates and Bonds                                                                             */
/* ------------------------------------------------------------------------------------------------ */

let SUBS = null;
/** Every Substrate: `{ slug, name, label, colour, kind, hardness, rules, riders, item }`. */
export function substrates() {
    if (SUBS) return SUBS;
    SUBS = {};
    for (const { item: it } of itemsUnder("assimilator-substrates")) {
        const s = flagOf(it).substrate;
        if (!s) continue;
        SUBS[s.slug] = {
            slug: s.slug, name: it.name, label: it.name.replace(/^Substrate:\s*/, ""), colour: s.colour, kind: s.kind,
            hardness: s.hardness ?? null, rules: it.system.rules ?? [], riders: it.flags?.[MOD]?.riders ?? [], item: it,
        };
    }
    return SUBS;
}

let BONDS = null;
/** Every Bond: `{ slug, name, pair: [a, b], rules, item }`. */
export function bonds() {
    if (BONDS) return BONDS;
    BONDS = {};
    for (const { ref, item: it } of itemsUnder("assimilator-bonds")) {
        const slug = ref.split("/").pop();
        BONDS[slug] = { slug, name: it.name, pair: flagOf(it).bond?.substrates ?? [], rules: it.system.rules ?? [], item: it };
    }
    return BONDS;
}

/* ------------------------------------------------------------------------------------------------ */
/*  Mass, the Depth cap and Bond slots: the `grants` flags of what the character owns               */
/* ------------------------------------------------------------------------------------------------ */

/** Each class feature's grants, by the level it arrives (from the class item's own list). */
export function featureGrants() {
    const out = [];
    for (const entry of Object.values(item(REF.cls).system.items)) {
        if (entry.uuid?.startsWith("Compendium.pf2e.")) continue;
        const it = item(entry.uuid.split(".").pop());
        const g = flagOf(it).grants;
        if (g) out.push({ level: entry.level, name: it.name, grants: g });
    }
    return out;
}

/** A feat's grants (`second-stomach` → `{ gem: 1 }`), or null. */
export function featGrants(slug) {
    return flagOf(item(`assimilator-feats/${slug}`)).grants ?? null;
}

/** Mass in each track, the Depth cap and the Bond slots at a level, with the feats taken. */
export function massAt(level, feats = new Set(), extra = []) {
    const out = { gem: 0, metal: 0, depthCap: 0, bondSlots: 0, merged: false };
    const add = (g) => {
        out.gem += g.gem ?? 0;
        out.metal += g.metal ?? 0;
        out.bondSlots += g.bondSlots ?? 0;
        out.depthCap = Math.max(out.depthCap, g.depthCap ?? 0);
        if (g.merged) out.merged = true;
    };
    for (const f of featureGrants()) if (f.level <= level) add(f.grants);
    for (const slug of feats) {
        const g = featGrants(slug);
        if (g) add(g);
    }
    for (const g of extra) add(g);
    return out;
}

/** The Instinct: the colour with the most Mass, both tracks. A tie is the player's: `prefer` wins it. */
export function instinctOf(paid, prefer) {
    const totals = Object.fromEntries(COLOURS.map((c) => [c, 0]));
    for (const [slug, d] of Object.entries(paid)) totals[substrates()[slug].colour] += d;
    const best = Math.max(...Object.values(totals));
    const tied = COLOURS.filter((c) => totals[c] === best);
    return { instinct: tied.includes(prefer) ? prefer : tied[0], totals };
}

/** "Half value (round down, minimum 1)" (engine.mjs `scaled`): three-quarters rounds up. */
export function scaled(n, scale = 1) {
    if (!(n > 0)) return 0;
    if (scale === 1) return n;
    return Math.max(1, scale === 0.75 ? Math.ceil(n * scale) : Math.floor(n * scale));
}

/** The Carapace's Hardness from Substrates: the highest single bonus, every one with Adamant Shell (#82). */
export function substrateHardness(depths, { stack = false } = {}) {
    const bonuses = [];
    for (const [slug, d] of Object.entries(depths)) {
        const ladder = substrates()[slug]?.hardness;
        if (ladder && d > 0) bonuses.push(d >= 5 ? Math.ceil((ladder[4] ?? 0) * 1.5) : ladder[Math.min(d, 4)] ?? 0);
    }
    if (!bonuses.length) return 0;
    return stack ? bonuses.reduce((a, b) => a + b, 0) : Math.max(...bonuses);
}

/** The Carapace's base Hardness, its Hit Points and the Broken Threshold, from The Carapace's text and rules. */
export function plateNumbers(level) {
    const base = stated(REF.carapace, 2, "Hardness 2");
    const rule = item(REF.carapace).system.rules.find((r) => r.property === "hp-max");
    const m = /(\d+)\s*\+\s*(\d+)\s*\*\s*@actor\.level/.exec(String(rule?.value ?? ""));
    const hp = m ? Number(m[1]) + Number(m[2]) * level : 10 + 5 * level;
    return { base, hp, threshold: Math.floor(hp / 2) };
}

/** The level a Depth first becomes reachable: the level whose feature raises the Depth cap to it. */
export function depthLevel(depth) {
    let best = null;
    for (const f of featureGrants()) if ((f.grants.depthCap ?? 0) >= depth && (best === null || f.level < best)) best = f.level;
    return best ?? 20;
}

/** The Instinct damage types, from the Instinct feature's text ("Red fire, Gold force, …"). */
export function instinctTypes() {
    const text = textOfItem(item(REF.instinct));
    const out = {};
    for (const c of COLOURS) {
        const m = new RegExp(`${c[0].toUpperCase()}${c.slice(1)} (\\w+)`).exec(text);
        if (!m) throw new Error(`The Instinct feature no longer names ${c}'s damage type`);
        out[c] = m[1];
    }
    return out;
}

/** Red's clause as the Instinct effect writes it: `{ substrate → [rules] }`. */
export function redRules() {
    const out = {};
    for (const r of item("assimilator-effects/instinct-red").system.rules) {
        const m = /^instinct-red-(.+?)(-bloodied)?$/.exec(r.slug ?? "");
        if (m) (out[m[1]] ??= []).push(r);
    }
    return out;
}
