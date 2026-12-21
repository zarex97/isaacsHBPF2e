/**
 * The Assimilator as the Simulator plays it (ADR 0008; the automation's ADR 0012): the spec its engine runs
 * (`npm run sim -- assimilator`).
 *
 * **A Subclass is an Instinct, and the Instinct is the dominant colour of the Mass** (guide §4.5; #156): nine
 * siblings, each a Build whose Lattice puts its Mass mostly into that colour (`assimilator/lattice.mjs` says how).
 * The chassis is `classFromContent` on `content/assimilator-class`; Mass, the Depth cap and Bond slots are the
 * features' and feats' `grants` flags; every Substrate's damage, Speed, saves, resistances, Hardness and fast healing
 * are its own rule elements, decided against the Depths held (`assimilator/rules.mjs`); the plugin plays the rest
 * (`assimilator/core.mjs`).
 *
 * Slots beyond the class feats (`meta.featLevels` keeps them apart), each measured by the engine's Swaps:
 *   3              the Mass split: `deep` (fill each Substrate to the cap in turn; the default) or `wide`
 *   7, 11          the splash: the third gem, the third metal — every gem or metal is an alternative (`gem:<slug>`)
 *   5, 9, 13, 17, 19   the five Bond slots (4th, 8th, 12th, 16th, 20th), numbered by the first Benchmark level they
 *                  can be measured at; `auto` is the default — the best Bond the Lattice meets
 *
 * Attributes: Strength key, Constitution high ("this class's most important secondary attribute", §1.2), Dexterity
 * mid, Wisdom low. Living Plate is explorer's clothing that is alive (item +0, Dexterity cap +5) and takes armour runes
 * on the standard curve; handwraps carry the Strike's (§4.1–4.2). Unarmoured proficiency, so the chassis's `unarmored`.
 */
import { item } from "./content.mjs";
import { featureFor, stated } from "./content.mjs";
import * as E from "./engine.mjs";
import { COLOURS, REF, bonds, instinctTypes, massAt, plateNumbers, scaled, substrates } from "./assimilator/content.mjs";
import { ALL, PLANS, lattice } from "./assimilator/lattice.mjs";
import { assimilatorPlugin, depthsNow, policyFor, stateOf } from "./assimilator/core.mjs";
import { growthActions, growthConfig, growthStatics, growthsPlugin } from "./assimilator/growths.mjs";
import { damageParts, dieSteps, extraDice, flatOn, strikeEnv, strikeRule, stepDie } from "./assimilator/rules.mjs";
import { MARKS, PARTIAL, entries } from "./assimilator/catalogue.mjs";
import { cutsFrom } from "./removal/cuts.mjs";

const CLASS_FEAT_LEVELS = [1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20];
const BOND_SLOTS = [5, 9, 13, 17, 19];

/**
 * The Default line, from the written rules alone (there are no community guides for a homebrew class). §8's own
 * advice — "a feat that raises Mass is the most valuable thing on most of these lists" — takes every Mass feat
 * but the first (Mass Growth, Greater Mass Growth, Legendary Mass): Second Stomach adds nothing at 1st, where Corrosive Bite
 * was measured at +0.9 VORP (zarex97/isaacs-pf2e-automation#355); §1.4 ("every Instinct clause keys off Depth")
 * takes the Depth feats (Deep Vein, Fifth Depth, Perfect Organism); Spit is the class's only ranged Strike (§4.5's
 * note says to take one); Barbed Growth, Two Instincts and Apex Predator are the passives every Build can use.
 * Per colour: White's Spit deals vitality, which harms nothing living (§4.5), so White takes Plated Guard; Gold's
 * clause and Apex Predator "do not stack — take the better" (§8.8), so Gold takes Unbreakable Shell.
 */
export const DEFAULT_LINE = {
    1: "corrosive-bite", 2: "spit", 4: "barbed-growth", 6: "deep-vein", 8: "mass-growth", 10: "two-instincts",
    12: "greater-mass-growth", 14: "apex-predator", 16: "legendary-mass", 18: "fifth-depth", 20: "perfect-organism",
};
// From the Swaps: halving Red's own clause for a second one costs it 3 points at 10th, so Red takes Shed Skin.
/** With Perfect Organism: how many Substrates of each track are paid to the cap before the rest are bound at Depth 1. */
const ORGANISM_CORE = 0;
const LINE_BY_COLOUR = { red: { 10: "shed-skin" }, white: { 2: "plated-guard" }, gold: { 14: "unbreakable-shell" } };
export const lineFor = (colour) => ({ ...DEFAULT_LINE, ...(LINE_BY_COLOUR[colour] ?? {}) });

/** Bonds by preference: what each adds to these fights, most first (the default takes the best the Lattice meets). */
const BOND_PREFERENCE = ["cold-reading", "molten-carapace", "solar-core", "hammerform", "crowned-fortune", "adamant-shell", "living-flame", "exsanguinary",
    "chitin-bloom", "runaway-growth", "blackfire", "lightning-lash", "rime-flow", "chimera", "transmutation"];

/** Every feat and feature the spec's code plays. */
const HANDLES = Object.entries(MARKS).filter(([, m]) => m.status === "modelled").map(([s]) => s);

export const meta = {
    id: "assimilator",
    name: "The Assimilator",
    subclasses: COLOURS,
    defaultSubclass: "purple",
    featLevels: CLASS_FEAT_LEVELS,
    slots: {
        ...Object.fromEntries(CLASS_FEAT_LEVELS.map((l) => [l, [DEFAULT_LINE[l]]])),
        3: ["deep", "wide"],
        7: ["default", ...ALL().gems.map((g) => `gem:${g}`)],
        11: ["default", ...ALL().metals.map((m) => `metal:${m}`)],
        ...Object.fromEntries(BOND_SLOTS.map((s) => [s, ["auto", ...Object.keys(bonds())]])),
    },
    handles: HANDLES,
    catalogue: { items: entries },
    marks: MARKS,
    partial: PARTIAL,
};

let CLASS_DATA = null;
const classData = () => (CLASS_DATA ??= E.classFromContent(item(REF.cls), featureFor));
const featureLevel = (name) => Object.values(item(REF.cls).system.items).find((e) => e.name === name)?.level ?? 20;

/* ------------------------------------------------------------------------------------------------ */
/*  Numbers stated in text (checked against the items by `stated`)                                  */
/* ------------------------------------------------------------------------------------------------ */

const ABERRATIONS = () => ({
    1: stated("assimilator-substrates/nickel", 1, "One Aberration"),
    2: stated("assimilator-substrates/nickel", 2, "Two Aberrations"),
    3: 2,
    4: stated("assimilator-substrates/nickel", 3, "Three Aberrations"),
});
const MOONSTONE = () => ({
    1: { value: stated("assimilator-substrates/moonstone", 2, /resistance 2 to that type/), uses: 1, types: 1 },
    2: { value: stated("assimilator-substrates/moonstone", 5, /Resistance 5\s*,\s*twice per encounter/), uses: 2, types: 1 },
    3: { value: stated("assimilator-substrates/moonstone", 8, /Resistance 8/), uses: 2, types: stated("assimilator-substrates/moonstone", 2, "two types at once") },
    4: { value: stated("assimilator-substrates/moonstone", 12, /Resistance 12/), uses: 99, types: stated("assimilator-substrates/moonstone", 3, "three types at once") },
});
const RESERVOIR = () => ({ low: stated("assimilator-substrates/amber", 3, "(max 3)"), high: stated("assimilator-substrates/amber", 5, "Max 5 charges") });

/* ------------------------------------------------------------------------------------------------ */
/*  The Build                                                                                        */
/* ------------------------------------------------------------------------------------------------ */

export function build(level, { subclass = meta.defaultSubclass, picks = {}, seat = "assimilator" } = {}) {
    const cuts = cutsFrom(picks, ["substrates", "gems", "metals", "sub:", "instinct", "bonds", "reflex", "apotheosis", "core:"]);
    const colour = subclass;
    if (!COLOURS.includes(colour)) throw new Error(`No Instinct "${subclass}"; try ${COLOURS.join(", ")}`);
    const plan = PLANS[colour];
    const subs = substrates();
    const types = instinctTypes();
    const instinctType = types[colour];
    const modelled = new Set([item(REF.cls).name]);
    const unmodelled = [];
    const note = (slug, name) => {
        modelled.add(name);
        if (PARTIAL[slug]) unmodelled.push({ item: name, what: PARTIAL[slug] });
    };

    // Feats: the colour's line, with the Slots' picks.
    const line = lineFor(colour);
    const feats = new Set();
    for (const lvl of CLASS_FEAT_LEVELS) {
        const pick = picks[lvl] ?? line[lvl];
        if (level >= lvl && pick && pick !== "none") feats.add(pick);
    }
    for (const f of feats) {
        const mark = MARKS[f];
        const name = item(`assimilator-feats/${f}`).name;
        if (mark && mark.status !== "unmodelled") note(f, name);
        else unmodelled.push({ item: name, what: mark?.reason ?? "not looked at" });
    }

    // Perfect Organism: every bound Substrate at Depth 2 at least; one paid deeper keeps its Depth.
    const perfectTo = stated("assimilator-feats/perfect-organism", 2, "at least at Depth 2");
    // Mass and the Lattice.
    const extra = feats.has("eat-the-world") ? [{ gem: stated("assimilator-feats/eat-the-world", 4, "4 temporary Mass") }] : [];
    const mass = massAt(level, feats, extra);
    const splash = {};
    const sGem = picks[7] && picks[7] !== "default" ? picks[7].replace(/^gem:/, "") : null;
    const sMetal = picks[11] && picks[11] !== "default" ? picks[11].replace(/^metal:/, "") : null;
    if (sGem) splash.gem = sGem;
    if (sMetal) splash.metal = sMetal;
    const { paid, instinct } = lattice(colour, mass, {
        mode: picks[3] === "wide" ? "wide" : "deep", splash, vein: feats.has("deep-vein"), fifth: feats.has("fifth-depth"), perfect: feats.has("perfect-organism"),
        core: Number([...cuts].find((c) => c.startsWith("core:"))?.split(":")[1] ?? ORGANISM_CORE),
    });
    const cap = mass.depthCap;
    // What a Substrate's Depth counts as from the start: Perfect Organism lifts every bound one to Depth 2.
    const boundAt = (s) => (paid[s] ? (feats.has("perfect-organism") ? Math.max(paid[s], Math.min(perfectTo, cap)) : paid[s]) : 0);

    // The Instinct clauses in force: the Instinct, and a second one (Two Instincts, Electrum at Depth 3, Omnivore).
    const clauses = new Map([[instinct, 1]]);
    const electrumColour = plan.electrum ?? plan.second;
    const second = [];
    if (boundAt("electrum") >= 3) second.push({ colour: electrumColour, scale: boundAt("electrum") >= 4 ? 1 : 0.5 });
    if (feats.has("two-instincts")) second.push({ colour: plan.second, scale: 0.5 });
    if (feats.has("omnivore")) second.push({ colour: plan.second, scale: 1 });
    const best = second.filter((s) => s.colour !== instinct).sort((a, b) => b.scale - a.scale)[0];
    let scale = 1;
    if (best) {
        scale = feats.has("instinct-fusion") || best.scale === 1 ? 1 : best.scale;
        if (scale !== 1 && best.colour === electrumColour && feats.has("transmutation")) scale = 0.75;
        clauses.set(best.colour, scale);
        clauses.set(instinct, scale);
    }

    // Effective Depths: what was paid, lifted by Gold's clause and Gilded Core, shifted by Purple's, Perfect Organism.
    const depths = { ...paid };
    const vein = plan.vein;
    const capOf = (s) => (feats.has("fifth-depth") && s === vein ? 5 : feats.has("deep-vein") && s === vein ? Math.min(4, cap + 1) : cap);
    if (feats.has("perfect-organism")) for (const s of Object.keys(depths)) depths[s] = Math.max(depths[s], Math.min(perfectTo, capOf(s)));
    const held = () => Object.keys(depths);
    const belowCap = (order) => order.find((s) => depths[s] > 0 && depths[s] < capOf(s));
    let goldTarget = null;
    if (clauses.has("gold")) {
        goldTarget = plan.amplify.find((s) => depths[s] > 0) ?? held()[0];
        const up = belowCap(plan.amplify);
        if (up) depths[up] += 1;
    }
    if (boundAt("gold") >= 1) {
        // Gilded Core: one other Substrate one Depth higher (two at Depth 3), never above the cap.
        for (let i = 0; i < (boundAt("gold") >= 3 ? 2 : 1); i++) {
            const up = belowCap([...plan.amplify, ...held()].filter((s) => s !== "gold"));
            if (up) depths[up] += 1;
        }
    }
    if (clauses.has("purple")) {
        // One Substrate one Depth higher, and one other "randomly determined" one Depth lower: the last-fed one here.
        const up = belowCap([...plan.gems, ...plan.metals, ...held()]);
        if (up) depths[up] += 1;
        const down = held().filter((s) => s !== up).at(-1);
        if (down) depths[down] = Math.max(depths[down] - 1, feats.has("perfect-organism") ? perfectTo : 0);
    }
    for (const s of held()) if (!(depths[s] > 0) || cuts.has(`sub:${s}`) || cuts.has("substrates") || (cuts.has("gems") && subs[s].kind === "gem") || (cuts.has("metals") && subs[s].kind !== "gem")) delete depths[s];
    if (cuts.has("instinct")) clauses.clear();

    // The chassis.
    const data = classData();
    const attributes = { str: "key", con: "high", dex: "mid", wis: "low", int: "dump", cha: "dump" };
    const c = E.chassisOf(data, { level, key: "str", attributes, armor: { category: "unarmored", item: 0, dexCap: 5 }, weapon: { category: "unarmed" } });
    for (const f of data.features) if (f.level <= level) {
        const slug = Object.keys(MARKS).find((s) => s === f.name.toLowerCase().replace(/[()]/g, "").replace(/\s+/g, "-"));
        if (slug && MARKS[slug].status !== "unmodelled") note(slug, f.name);
    }

    // The Strikes, from the rules that make them.
    const env0 = strikeEnv({ depth: (s) => depths[s] ?? 0 });
    const steps = Object.keys(depths).reduce((n, s) => n + dieSteps(subs[s].rules, env0), 0);
    const carapaceRule = item(REF.carapace).system.rules.find((r) => r.key === "Strike");
    const aberrations = aberrationsFor(depths, feats, cuts.has("bonds") ? new Set() : cfgBonds(colour, depths, feats, mass, picks).active);
    const dice = E.runes.strikingDice(level);
    const apex = Object.fromEntries((item("assimilator-feats/apex-growth").system.rules ?? []).map((r) => [String(r.predicate?.[0] ?? "").replace("item:slug:", ""), r.dieSize]));
    const mk = (id, rule, o = {}) => {
        const die = o.die ?? rule.damage.base.die;
        const type = String(rule.damage.base.damageType).startsWith("{") ? instinctType : rule.damage.base.damageType;
        const range = rule.range?.increment ?? rule.range ?? null;
        const s = E.weaponStrike(c, { id, name: o.name ?? rule.label, die, type, traits: [...(rule.traits ?? []), ...(o.traits ?? [])], attribute: "str",
            ...(range ? { range, damageAttribute: null } : { reach: o.reach ?? 5 }) });
        if (o.diceCount) s.damage = s.damage.replace(/^\d+d/, `${o.diceCount}d`);
        return { ...s, assim: true, slug: o.slug ?? id, die, dice: o.diceCount ?? dice, apexDie: apex[o.slug ?? id] ?? null, feature: o.feature ?? rule.label, ...(o.extraProps ?? {}) };
    };
    const carapaceDie = stepDie(carapaceRule.damage.base.die, steps);
    const carapaceTraits = aberrations.includes("maw") ? ["deadly-d8"] : [];
    const actions = [mk("carapace-strike", carapaceRule, { die: carapaceDie, traits: carapaceTraits, feature: "Carapace Strike" })];
    modelled.add(item(REF.carapace).name);
    if (feats.has("reach-of-the-thing")) actions.push({ ...actions[0], id: "carapace-strike-reach", reach: 10, perRound: 1, feature: "Reach of the Thing" });
    if (feats.has("corrosive-bite")) {
        // Persistent damage doubles on a critical hit, as pf2e rolls it.
        const acid = (n) => [{ type: "persistent", formula: `${n}d6`, damageType: "acid" }];
        stated("assimilator-feats/corrosive-bite", 6, "1d6 persistent acid damage");
        actions.push({ ...actions[0], id: "corrosive-bite", name: "Corrosive Bite", perRound: 1, feature: "Corrosive Bite", effects: { success: acid(1), criticalSuccess: acid(2) } });
    }
    if (feats.has("grasping-plates")) actions.push(mk("talons", item("assimilator-feats/grasping-plates").system.rules[0], { slug: "talons", feature: "Talons" }));
    if (aberrations.includes("limb")) actions.push(mk("aberrant-limb", item("assimilator-effects/aberration-limb").system.rules[0], { slug: "aberrant-limb", feature: "Nickel (Aberrant Limb)" }));
    if (feats.has("spit")) actions.push(mk("spit", item("assimilator-feats/spit").system.rules[0], { slug: "spit", feature: "Spit" }));
    const channel = depths.cobalt ? strikeRule(subs.cobalt.rules, env0) : null;
    if (channel) actions.push(mk("arcane-channel", channel, { slug: "arcane-channel", diceCount: channel.damage.base.dice + dice - 1, feature: "Cobalt (Arcane Channel)", extraProps: { mutation: "cobalt" } }));
    const bondInfo = cuts.has("bonds") ? { slotted: [], active: new Set() } : cfgBonds(colour, depths, feats, mass, picks);
    if (bondInfo.active.has("hammerform")) {
        actions.push({ ...actions[0], id: "carapace-strike-fatal", traits: [...actions[0].traits, "fatal-d10"], needsMoved: true, feature: "Hammerform" });
    }

    // Static numbers: Speed, saves.
    const saveEnv = strikeEnv({ depth: (s) => depths[s] ?? 0, extra: new Set(["item:type:spell", "item:trait:magical", "origin:item:type:spell"]) });
    let speed = 25;
    const standing = [];
    for (const [s, d] of Object.entries(depths)) {
        const sub = subs[s];
        speed += flatOn(sub.rules, "land-speed", env0, { fifth: d >= 5 });
        const mods = [];
        for (const [sel, domains] of [["saving-throw", ["saving-throw"]], ["fortitude", ["fortitude"]], ["athletics", ["skill:athletics"]]]) {
            for (const r of sub.rules.filter((x) => x.key === "FlatModifier" && [].concat(x.selector).includes(sel))) {
                if (flatOn([r], sel, saveEnv)) mods.push({ domains, value: Number(r.value), type: r.type ?? "untyped" });
            }
        }
        if (mods.length) standing.push({ slug: `substrate-${s}`, feature: sub.label, modifiers: mods });
    }
    if (clauses.has("orange")) {
        const orange = Object.keys(depths).filter((s) => subs[s].colour === "orange").length;
        speed += 5 * scaled(orange, clauses.get("orange"));
    }
    if (aberrations.includes("plate")) speed += flatOn(item("assimilator-effects/aberration-plate").system.rules, "land-speed", env0);

    // The plugin's configuration.
    const plate = plateNumbers(level);
    const mutationType = (slug) => subs[slug].rules.find((r) => r.key === "DamageDice" && !r.critical && r.damageType && !String(r.damageType).startsWith("{"))?.damageType ?? null;
    const moon = MOONSTONE();
    const reservoir = RESERVOIR();
    const greaterTarget = feats.has("greater-bond") ? [...bondInfo.active].find((b) => ["molten-carapace", "living-flame", "chitin-bloom"].includes(b)) : null;
    const cfg = {
        level, colour, cap, feats, depths, instinctType, mutationType,
        electrum: (paid.electrum ?? 0) ? electrumColour : null,
        clause: (c2) => clauses.get(c2) ?? 0,
        bondsOn: bondInfo.active,
        greater: (bond, n) => (bond === greaterTarget ? Math.ceil(n * 1.5) : n),
        plate, unbreakable: !cuts.has("apotheosis") && level >= featureLevel("Apotheosis"), noApotheosis: cuts.has("apotheosis"),
        plateAberration: aberrations.includes("plate") ? stated("assimilator-effects/aberration-plate", 3, "Hardness +3") : 0,
        reflexLevel: cuts.has("reflex") ? 99 : featureLevel("Symbiotic Reflex"), livingWeaponLevel: featureLevel("Living Weapon"),
        goldTarget, gildedTarget: boundAt("gold") >= 4 ? goldTarget ?? plan.amplify.find((s) => depths[s]) : null,
        consumeTarget: belowCap([...plan.gems, ...plan.metals, ...held()]) ?? null,
        hungerTarget: belowCap([...plan.gems, ...plan.metals, ...held()]) ?? null,
        devourPick: ["ruby", "amethyst", "sapphire", "jet", "garnet"].find((s) => !depths[s]) ?? null,
        devourDepth: 2,
        apexGrowth: feats.has("apex-growth"),
        extraDiceOf: (slug, env) => extraDice(subs[slug].rules, env),
        bestBelowFour: (d, not = null) => Object.keys(d).filter((s) => s !== not && d[s] > 0 && d[s] < 4 && mutationType(s)).sort((a, b) => d[b] - d[a])[0] ?? null,
        moonstoneDepth: (d, ok) => {
            let md = d.moonstone ?? 0;
            if (feats.has("perfect-adaptation")) md = md ? md + 1 : 2;
            md = Math.min(4, md);
            if (!md || (md >= 3 && !ok && !feats.has("perfect-adaptation"))) return null;
            return moon[md];
        },
        reservoirMax: (d) => ((d.amber ?? 0) >= 2 ? reservoir.high : reservoir.low),
        reservoirType: "fire", zincType: "fire",
    };

    // Athletics is the class's own skill (it moves what it hits), Recall Knowledge an untrained mind's with one trained Lore.
    const athletics = E.skillModifier(c.attr.str, level >= 15 ? 4 : level >= 7 ? 3 : level >= 3 ? 2 : 1, level);
    cfg.growth = growthConfig(cfg, { classDC: c.classDC, athletics, lore: E.skillModifier(c.attr.wis, 1, level) });
    cfg.mindstorm = bondInfo.active.has("mindstorm") ? [{ type: "condition", slug: "stupefied", value: stated("assimilator-bonds/mindstorm", 1, "stupefied 1"), duration: { turns: 1, phase: "end", of: "target" } }] : null;
    const statics = growthStatics(cfg);
    cfg.refuses = statics.refuses;
    standing.push(...statics.standing);
    actions.push(...classActions(level, cfg, { feats, depths, aberrations, instinctType, c }), ...growthActions(cfg));
    // Mindstorm: whoever fails a save against a Mutation is stupefied for it.
    if (cfg.mindstorm) for (const a of actions) if (a.mutation && a.kind === "save") a.effects = { ...a.effects, failure: [...(a.effects?.failure ?? []), ...cfg.mindstorm], criticalFailure: [...(a.effects?.criticalFailure ?? []), ...cfg.mindstorm] };

    // Coverage: every Substrate, Bond, Aberration and feature this Build plays.
    for (const s of Object.keys(depths)) {
        const mark = MARKS[s];
        if (mark && mark.status !== "unmodelled") note(s, subs[s].name);
        else unmodelled.push({ item: subs[s].name, what: mark?.reason ?? "not looked at" });
    }
    for (const b of bondInfo.slotted) {
        const name = bonds()[b].name;
        if (!bondInfo.active.has(b)) unmodelled.push({ item: name, what: `suppressed: needs ${bonds()[b].pair.join(" and ")} at Depth 2` });
        else if (MARKS[b] && MARKS[b].status !== "unmodelled") note(b, name);
        else unmodelled.push({ item: name, what: MARKS[b]?.reason ?? "not looked at" });
    }
    for (const ref of [REF.block, REF.instinct, REF.assimilation, ...(level >= cfg.reflexLevel ? [REF.reflex] : [])]) modelled.add(item(ref).name);
    if (clauses.has("blue")) modelled.add(item(REF.study).name);

    return {
        id: seat, name: `Assimilator (${colour})`, side: "party", level,
        hp: c.hp, ac: c.ac, speed, perception: c.perception, saves: c.saves, classDC: c.classDC, spellDC: c.classDC,
        saveAdjustments: E.saveAdjustmentsOf(data, level),
        attributes: c.attr, skills: { athletics },
        ...(statics.iwr ? { iwr: statics.iwr } : {}), ...(statics.blindFight ? { blindFight: true } : {}),
        reactions: [],
        standing,
        actions,
        plugins: [assimilatorPlugin(cfg), growthsPlugin(cfg)],
        policy: policyFor(cfg),
        lattice: { paid, depths, instinct, mass, bonds: [...bondInfo.active], aberrations },
        coverage: { modelled: [...modelled], unmodelled: [...new Map(unmodelled.map((u) => [`${u.item}\u0000${u.what}`, u])).values()] },
    };
}

/** The Bonds slotted and in force: the Slots' picks, else the best the Lattice meets (`BOND_PREFERENCE`). */
function cfgBonds(colour, depths, feats, mass, picks) {
    const all = bonds();
    const slots = mass.bondSlots;
    // Electrum at Depth 2 stands in for either Substrate of one Bond: the first preferred one it completes.
    const own = (b, need = 2) => all[b].pair.every((s) => (depths[s] ?? 0) >= need);
    const lent = (depths.electrum ?? 0) >= 2 ? BOND_PREFERENCE.find((b) => !own(b) && all[b].pair.some((s) => (depths[s] ?? 0) >= 2)) : null;
    const meets = (b, need = 2) => own(b, need) || (need === 2 && b === lent);
    const deepBond = feats.has("bonded-deep") ? BOND_PREFERENCE.find((b) => !meets(b) && meets(b, 1)) : null;
    const ok = (b) => meets(b) || b === deepBond;
    const slotted = [];
    for (let i = 0; i < slots; i++) {
        const pick = picks[BOND_SLOTS[i]];
        if (pick && pick !== "auto" && all[pick]) slotted.push(pick);
    }
    for (const b of BOND_PREFERENCE) {
        if (slotted.length >= slots) break;
        if (!slotted.includes(b) && ok(b)) slotted.push(b);
    }
    return { slotted, active: new Set(slotted.filter(ok)) };
}

/** Nickel's Aberrations (and Chimeric Frame's, and Chimera's one more): the Gland first, then the Maw, the Limb, the Plate. */
function aberrationsFor(depths, feats, active) {
    let n = depths.nickel ? ABERRATIONS()[Math.min(4, depths.nickel)] : 0;
    if (feats.has("chimeric-frame")) n += stated("assimilator-feats/chimeric-frame", 2, "two of Nickel's Aberrations");
    if (active.has("chimera")) n += 1;
    return ["gland", "maw", "limb", "plate"].slice(0, Math.min(4, n));
}

/* ------------------------------------------------------------------------------------------------ */
/*  The class's own actions                                                                          */
/* ------------------------------------------------------------------------------------------------ */

function classActions(level, cfg, { feats, depths, aberrations, instinctType }) {
    const out = [];
    const near = (fight, actor, feet) => E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= feet);
    const threat = (fight, actor) => Math.max(1, E.threatPerAction(fight, actor));

    if (feats.has("plated-guard")) {
        const rule = item("assimilator-effects/effect-plated-guard").system.rules[0];
        out.push({ id: "plated-guard", kind: "buff", self: true, cost: 1, assim: true, feature: "Plated Guard",
            effect: { slug: "plated-guard", modifiers: [{ domains: ["ac"], value: rule.value, type: rule.type }], duration: { turns: 1, phase: "start" } } });
    }
    if (feats.has("devour")) {
        out.push({ id: "devour", kind: "custom", cost: 1, traits: ["manipulate"], assim: true, feature: "Devour", frequency: { per: "encounter", max: 1 },
            candidates: (fight, actor) => (actor.hp < actor.maxHp * 0.75 ? [{ targets: [] }] : []),
            score: (fight, actor) => 0.6 * cfg.level,
            run: (fight, actor) => {
                const m = stateOf(actor, cfg);
                const now = m.enc.buffers.get(actor.id);
                if (!now || now.amount < cfg.level) m.enc.buffers.set(actor.id, { amount: cfg.level, label: "Devour" });
            } });
    }
    if (feats.has("twin-maw")) {
        out.push({ id: "twin-maw", kind: "custom", cost: 2, traits: ["attack"], assim: true, feature: "Twin Maw",
            candidates: (fight, actor) => near(fight, actor, 5).map((f) => ({ targets: [f] })),
            score: (fight, actor, cand, state) => {
                const s = actor.spec.actions[0];
                const one = E.scoreOf(fight, actor, { action: s, targets: cand.targets }, state);
                const two = E.scoreOf(fight, actor, { action: s, targets: cand.targets }, { ...state, attacksMade: state.attacksMade + 1 });
                return one + two - 0.1;
            },
            run: (fight, actor, choice) => {
                for (let i = 0; i < 2; i++) if (E.isUp(choice.targets[0])) E.strike(fight, actor, { action: { ...actor.spec.actions[0], feature: "Twin Maw" }, targets: choice.targets });
            } });
    }
    if (cfg.clause("blue")) {
        out.push({ id: "study", kind: "custom", cost: 1, traits: ["concentrate"], assim: true, feature: "Instinct (Blue)",
            candidates: (fight, actor) => {
                const m = stateOf(actor, cfg);
                return near(fight, actor, actor.spec.speed + 10).filter((f) => m.enc?.studied !== f.id).map((f) => ({ targets: [f] }));
            },
            score: (fight, actor, cand) => {
                const m = stateOf(actor, cfg);
                if (m.enc?.studied && E.isUp(fight.byId.get(m.enc.studied))) return 0;
                return (cfg.bondsOn.has("cold-reading") ? 2 : 0.5) * Math.max(1, E.threatPerAction(fight, cand.targets[0]));
            },
            run: (fight, actor, choice) => {
                stateOf(actor, cfg).enc.studied = choice.targets[0].id;
            } });
    }
    if (cfg.bondsOn.has("solar-core")) {
        out.push({ id: "ignite-the-solar-core", kind: "custom", cost: 2, traits: [], assim: true, feature: "Solar Core", frequency: { per: "encounter", max: 1 },
            candidates: (fight, actor) => (near(fight, actor, 30).length ? [{ targets: [] }] : []),
            score: (fight, actor) => (fight.round <= 2 ? 2.2 : 0.8) * threat(fight, actor),
            run: (fight, actor) => {
                stateOf(actor, cfg).enc.solarUntil = fight.round + 9;
            } });
    }
    const mutationSave = (o) => ({ kind: "save", dc: "class", assim: true, ...o });
    if (aberrations.includes("gland")) {
        const gland = item("assimilator-class-features/aberrant-gland");
        const rider = gland.flags["isaacs-hb-pf2e"].riders.find((r) => r.predicate?.includes(`assimilator:instinct:${cfg.colour}`));
        const area = gland.flags["isaacs-hb-pf2e"].areaTargeting.area;
        out.push(mutationSave({ id: "aberrant-gland", feature: "Nickel (Aberrant Gland)", cost: gland.system.actions.value, save: rider.apply.statistic, basic: true,
            damage: rider.apply.riders[0].apply.formula, type: rider.apply.riders[0].apply.damageType, area: { type: area.type, size: area.value },
            frequency: { per: "encounter", max: 1 }, mutation: "nickel" }));
    }
    const ok = (fight, actor) => cfg.unbreakable || stateOf(actor, cfg).day.plate >= cfg.plate.threshold;
    if ((depths.magnesium ?? 0) >= 2) {
        const d = depths.magnesium;
        const flare = mutationSave({ id: "flare", feature: "Magnesium (Flare)", cost: 1, save: "fortitude",
            area: { type: "emanation", size: d >= 4 ? stated("assimilator-substrates/magnesium", 30, "The emanation becomes 30 feet") : stated("assimilator-substrates/magnesium", 15, "15-foot emanation") },
            effects: { failure: [{ type: "condition", slug: d >= 3 ? "blinded" : "dazzled", value: 1, duration: { turns: 1, phase: "end", of: "target" } }],
                criticalFailure: [{ type: "condition", slug: d >= 3 ? "blinded" : "dazzled", value: 1, duration: { turns: 1, phase: "end", of: "target" } }] },
            frequency: { per: "encounter", max: 1 }, mutation: "magnesium" });
        out.push(d >= 3 ? { ...flare, allowed: ok } : flare);
        if (d >= 4) out.push({ id: "healing-flare", kind: "heal", cost: 1, assim: true, feature: "Magnesium (Healing Flare)", formula: String(cfg.level), range: 30,
            frequency: { per: "day", max: 1 }, allowed: ok });
    }
    if ((depths.amber ?? 0) >= 4) {
        const dis = item("assimilator-class-features/discharge");
        const area = dis.flags["isaacs-hb-pf2e"].areaTargeting.area;
        out.push({ ...mutationSave({ id: "discharge", feature: "Amber (Discharge)", cost: dis.system.actions.value, save: "reflex", basic: true,
            damage: stated("assimilator-class-features/discharge", "6d6", "6d6"), type: cfg.reservoirType, area: { type: area.type, size: area.value }, mutation: "amber" }),
        allowed: (fight, actor, m) => ok(fight, actor) && m.enc.charges >= 3,
        });
    }
    if ((depths.jet ?? 0) >= 4) {
        out.push({ ...mutationSave({ id: "carrion-harvest", feature: "Jet (Carrion Harvest)", cost: 2, save: "fortitude", basic: false,
            damage: String(2 * cfg.level), type: "void", range: 30, frequency: { per: "day", max: 1 }, mutation: "jet" }),
        allowed: (fight, actor) => ok(fight, actor) && E.foesOf(fight, actor).some((f) => f.hp <= f.maxHp / 2 && E.distance(f, actor) <= 30) });
    }
    return out;
}
