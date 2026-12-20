/**
 * The Saint as the Simulator plays it (ADR 0008): the spec the automation's engine runs (`npm run sim -- saint`).
 *
 * A Subclass is a Cloth (twelve). Each Build is the class chassis read from `content/saint-class` (`classFromContent`),
 * the Sky, the Pool and the Default line's feats (`saint/core.mjs`, `saint/plugin.mjs`) and the Cloth's kit
 * (`saint/cloths.mjs`, `saint/libra.mjs`). Numbers come out of `content/`; a kit adds only what JSON cannot say.
 *
 * - **Chassis.** Strength key (every Cloth fights with its fists, Libra with its Arms), Constitution high, Wisdom mid,
 *   Dexterity low (the Gold Cloth caps it at +1). The Gold Cloth is the armour: its item bonus and cap are the armour
 *   item's, its runes the standard wealth curve. The fist (Cosmo Strike) takes the standard handwraps' runes.
 * - **Cosmo** is the engine's focus pool, sized from the class features' `focus.max` adds (1/2/3 at 1st/7th/13th), one
 *   point back per ten-minute rest (Refocus). A Technique heightens once per rank above its own (a rank is half the
 *   level, rounded up), one step more from Cloth Attunement (17th) and Cosmo Legend, and `SKY_STEPS` more on a lit day.
 * - **The Sky** is rolled once per simulated day (see `saint/core.mjs`). `picks.sky` — or `SAINT_SKY` in the
 *   environment, which is how `node build/sim.mjs saint --sky <state>` reaches the worker threads — forces the day's
 *   relation to the Cloth: `neither`, `ascendant` or `zenith`. The spec carries the forced state as data (`sky`), so
 *   the run cache keeps the four runs apart.
 *
 * **The Default line, per Cloth.** There are no community guides for this homebrew class, so each pick began as the class
 * feat whose text does the most in a fight for the Cloth's role, and the Swaps overturned the ones they beat by 1.5 or more:
 *
 *   1  Saint's Vow (over Fists of the Constellation, by 1.8 for Leo and 1.9 for Virgo)
 *   2  Heated-Up Cosmo (a Focus Point back mid-fight, once a day) — Cloth Bond for Sagittarius, the one Cloth whose
 *      Signature is a spell attack
 *   4  Rise (stay up once a day) — Second Cloth Technique (Lightning Bolt) for Gemini and Virgo, whose Signatures deal
 *      no damage
 *   6  Burning Cosmo (Demoralize at 60 feet with the key attribute; a 30-foot wave on a lit day) — Rise for Virgo, who
 *      took the second Technique at 4th; that Technique for Aries, whose own deal little (+5.8)
 *   8  Twin Cosmo (a Technique as a reaction when an ally drops)
 *  10  Cosmo Legend (every Technique one step higher)
 *  12  Second Ascension (one fight a day Ascendant, or Zenith on the Saint's own day)
 *  14  Speed of Light (quickened for the day's last fight) — Rising Cosmo for Aries and Leo
 *  16  Rising Cosmo — Zenith Reach (Burn Your Cosmo twice) for Libra, and for the two who have Rising Cosmo already
 *  18  Not by the Same Attack (resistance and +2 against an attack already taken)
 *  20  Constellation of One (the Ascendant Boon every day, the Zenith Boon on the Saint's own)
 *
 * Each slot's alternatives are `meta.slots`, for the Swaps.
 *
 * **The Seventh Sense** (15th) lets Strikes ignore resistance and physical immunity, and Atomic Dissolution (16th) lowers
 * every resistance by 5: both are the spec's `ignoresResistance`, read by the engine.
 */
import { featureFor, item, itemsUnder, stated } from "./content.mjs";
import * as E from "./engine.mjs";
import { REF, fistStrikes, poolSize, techniqueActions, goldCloth } from "./saint/core.mjs";
import { corePlugin, featActions, policy } from "./saint/plugin.mjs";
import { CLOTHS as ELEVEN } from "./saint/cloths.mjs";
import { libra } from "./saint/libra.mjs";
import { cutsFrom } from "./removal/cuts.mjs";

const CLOTHS = { ...ELEVEN, libra };
const ORDER = ["aries", "taurus", "gemini", "cancer", "leo", "virgo", "libra", "scorpio", "sagittarius", "capricorn", "aquarius", "pisces"];
const SKY_STATES = ["neither", "ascendant", "zenith"];

/** The Default line every Cloth shares, and where a Cloth departs from it: re-picked from the Swaps after the review (#214). */
const DEFAULT_LINE = {
    1: "saints-vow", 2: "heated-up-cosmo", 4: "rise", 6: "burning-cosmo", 8: "twin-cosmo", 10: "cosmo-legend",
    12: "second-ascension", 14: "speed-of-light", 16: "rising-cosmo", 18: "not-by-the-same-attack", 20: "constellation-of-one",
};
const CLOTH_LINE = {
    aries: { 6: "second-cloth-technique", 14: "rising-cosmo", 16: "zenith-reach" },
    leo: { 14: "rising-cosmo", 16: "zenith-reach" },
    libra: { 16: "zenith-reach" },
    sagittarius: { 2: "cloth-bond" },
    gemini: { 4: "second-cloth-technique" },
    virgo: { 4: "second-cloth-technique", 6: "rise" },
};

/** A Cloth's whole Default line by Slot. */
export const lineOf = (cloth) => ({ ...DEFAULT_LINE, ...(CLOTH_LINE[cloth] ?? {}) });

/* ------------------------------------------------------------------------------------------------ */
/*  The Catalogue                                                                                    */
/* ------------------------------------------------------------------------------------------------ */

/** The level a granted action or Art arrives at: the feature or boon that grants it. */
const ACTION_LEVELS = { arayashiki: 19, "attuned-casting": 17, "burn-your-cosmo": 15, adapt: 18, dissolve: 16, "athenas-temper": 19 };

function catalogueItems() {
    const levels = new Map(Object.values(item(REF.cls).system.items).map((e) => [e.uuid?.split(".").pop() ?? e.name, e.level]));
    const out = [];
    const add = (slug, kind, level, j) => out.push({ slug, kind, level, item: { ...E.slimItem(j), slug } });
    for (const { file, item: j } of itemsUnder("saint-feats")) add(file, "feat", j.system.level?.value ?? 1, j);
    for (const { file, item: j } of itemsUnder("saint-class-features/core")) add(file, "feature", levels.get(j.name) ?? 1, j);
    for (const { file, item: j } of itemsUnder("saint-class-features/cloths")) add(file, "feature", 1, j);
    for (const { file, item: j } of itemsUnder("saint-class-features/actions")) add(file, "feature", ACTION_LEVELS[file] ?? 1, j);
    for (const { file, item: j } of itemsUnder("saint-class-features/libra-arts")) add(file, "feature", 1, j);
    return out;
}

const MARKS = E.catalogueMarks({
    modelled: {
        "-": [
            // the chassis and the class's own machinery
            "armor-expertise", "ascendant-constellation", "cloth-attunement", "cloth-mastery", "cosmo", "cosmo-expertise", "cosmo-mastery",
            "cosmo-strike", "eighth-sense-arayashiki", "expert-cosmo-strike", "fourth-technique-ultimate", "second-cosmo", "second-technique",
            "shelter-of-the-cloth", "the-cloth", "third-cosmo", "third-technique-cloth-ability", "unfailing-cosmo",
            // the twelve Cloths, each its Subclass's kit
            "aries-the-wall", "taurus-the-horn", "gemini-the-other-dimension", "cancer-the-yellow-spring", "leo-the-lightning", "virgo-nearest-to-god",
            "libra-the-weapons", "scorpio-the-needle", "sagittarius-the-arrow", "capricorn-excalibur", "aquarius-absolute-zero", "pisces-the-roses",
            // the actions the features, boons and feats grant
            "adapt", "arayashiki", "athenas-temper", "attuned-casting", "aurora-execution", "bloody-rose", "burn-your-cosmo", "dimension-step",
            "golden-arrow-named-shot", "om", "open-your-eyes", "place-a-scarlet-needle", "rozan-hyaku-ry-ha", "sever", "six-realms-unmade",
            "star-guard", "star-guard-exile", "summon-an-arm", "the-yellow-spring-is-here", "the-yellow-spring-opens", "vows-answer",
            "the-crossing", "the-turning-guard",
            // the feats the Default line and its alternatives play
            "fists-of-the-constellation", "saints-vow", "heated-up-cosmo", "cloth-bond", "rise", "second-cloth-technique", "burning-cosmo",
            "speed-of-sound", "twin-cosmo", "cosmo-legend", "cosmo-overflow", "second-ascension", "rising-cosmo", "speed-of-light", "zenith-reach",
            "not-by-the-same-attack", "the-thirteenth", "two-skies", "constellation-of-one",
            "golden-cosmo", "cloth-resonance", "atomic-dissolution", "entrust-your-cosmo",
            // senses: the flank and the hidden attacker refused, resistance ignored
            "sixth-sense", "seventh-sense",
            // Gemini's two aspects, and Libra's other Arms
            "swap-aspect", "setting-the-tide", "rebound-rhythm", "the-twin-bulwark", "the-twin-bulwark-riposte", "the-whirling-circle", "the-whirling-circle-greater",
        ],
    },
    inert: {
        "a trained skill and Astronomy Lore": ["sky-reading"],
        "the Cloth stays summoned through every fight": ["summon-or-dismiss-cloth"],
        "destroys objects and structures: the benchmark has none": ["dissolve"],
        "travel and storage": ["pandora-box"],
        "foreknowledge of the sky changes no fight": ["read-the-constellation"],
        "information only: the saves it names are what the policy already reads straight from the creature": ["cosmo-sense"],
        "needs two other casters with the feat beside the Saint: never in the benchmark party": ["athena-exclamation"],
        "lengthens Arayashiki past a fight's length; the return from death is campaign-scale": ["beyond-the-eighth"],
    },
});

const SLOTS = {
    1: ["saints-vow", "fists-of-the-constellation"],
    2: ["heated-up-cosmo", "cloth-bond"],
    4: ["rise", "second-cloth-technique"],
    6: ["burning-cosmo", "speed-of-sound"],
    8: ["twin-cosmo", "none"],
    10: ["cosmo-legend", "cosmo-overflow", "golden-cosmo"],
    12: ["second-ascension", "cloth-resonance"],
    14: ["speed-of-light", "rising-cosmo"],
    16: ["rising-cosmo", "zenith-reach", "atomic-dissolution"],
    18: ["not-by-the-same-attack", "entrust-your-cosmo", "the-thirteenth", "two-skies"],
    20: ["constellation-of-one", "none"],
};

export const meta = {
    id: "saint",
    name: "The Saint",
    subclasses: ORDER,
    defaultSubclass: "aries",
    slots: SLOTS,
    handles: Object.entries(MARKS).filter(([, m]) => m.status === "modelled").map(([s]) => s),
    marks: MARKS,
    catalogue: { items: catalogueItems },
    skyStates: SKY_STATES,
};

/* ------------------------------------------------------------------------------------------------ */
/*  A Build                                                                                          */
/* ------------------------------------------------------------------------------------------------ */

let CLASS_DATA = null;
const classData = () => (CLASS_DATA ??= E.classFromContent(item(REF.cls), featureFor));

/** The level each Technique slot arrives at, from the class's own features. */
function slotLevels() {
    const by = new Map(Object.values(item(REF.cls).system.items).map((e) => [e.name, e.level]));
    return [1, by.get("Second Technique"), by.get("Third Technique (Cloth Ability)"), by.get("Fourth Technique (Ultimate)")];
}

/** What the Saint's damage goes through: the Seventh Sense's Strikes every resistance, Atomic Dissolution's 5 of any. */
function ignoring(level, feats) {
    const strikes = [];
    if (level >= 15) {
        stated(REF.seventh, null, "Your Strikes ignore resistances and bypass all material weaknesses and immunities");
        strikes.push({ types: "all" }, { types: "physical", immunity: 0 });
    }
    const spec = feats.has("atomic-dissolution") ? [{ types: "all", amount: stated(REF.feat("atomic-dissolution"), 5, "5 lower") }] : [];
    return { strikes, spec, melee: strikes.length ? strikes.map((r) => ({ ...r, when: "melee-strike" })) : [] };
}

export function build(level, { subclass = meta.defaultSubclass, picks = {}, seat = "saint" } = {}) {
    const cuts = cutsFrom(picks, ["sky", "star-guard", "arayashiki", "seventh", "quick"]);
    const cloth = CLOTHS[subclass];
    if (!cloth) throw new Error(`No Cloth "${subclass}"; try ${ORDER.join(", ")}`);
    const forcedSky = picks.sky ?? process.env.SAINT_SKY ?? null;
    if (forcedSky && !SKY_STATES.includes(forcedSky)) throw new Error(`No sky "${forcedSky}"; try ${SKY_STATES.join(", ")}`);

    const key = "str";
    const attributes = { str: "key", con: "high", wis: "mid", dex: "low", int: "dump", cha: "dump" };
    const armor = goldCloth();
    const data = classData();
    const c = E.chassisOf(data, { level, key, attributes, armor: { category: armor.category, item: armor.item, dexCap: armor.dexCap }, weapon: { category: "unarmed" } });

    const line = lineOf(subclass);
    const feats = new Set();
    for (const [lvl, feat] of Object.entries(line)) {
        const chosen = picks[lvl] ?? feat;
        if (level >= Number(lvl) && chosen && chosen !== "none") feats.add(chosen);
    }
    const keyMod = c.attr[key];
    const rank = Math.ceil(level / 2)
        + (level >= 17 ? stated(REF.attunement, 1, "one additional heightening step") : 0)
        + (feats.has("cosmo-legend") ? stated(REF.feat("cosmo-legend"), 1, "one additional heightening step") : 0);
    const demoralizeBonus = cloth.demoralizeBonus?.() ?? 0;
    const ctx = {
        level, c, key, keyMod, feats, cloth, rank, slotLevels: slotLevels(), baseSpeed: 25,
        classDC: c.classDC, spellAttack: c.classDC - 10, options: new Set(),
        intimidation: E.skillModifier(keyMod, E.primarySkill(level), level) + demoralizeBonus,
        modelled: new Set([item(REF.cls).name, item(REF.goldCloth).name]), unmodelled: [],
    };
    ctx.tech = (slot, opts = {}) => (level >= ctx.slotLevels[slot] ? techniqueActions(ctx, cloth.techniques[slot], opts) : []);

    // The class's own features this spec plays.
    for (const ref of [REF.cosmo, REF.ascendant, REF.unfailing, REF.shelter, "saint-class-features/the-cloth",
        ...(level >= 7 ? ["saint-class-features/second-cosmo"] : []), ...(level >= 13 ? ["saint-class-features/third-cosmo", "saint-class-features/cloth-mastery", "saint-class-features/armor-expertise"] : []),
        ...(level >= 9 ? ["saint-class-features/cosmo-expertise"] : []), ...(level >= 15 ? [REF.seventh, REF.burn] : []),
        ...(level >= 17 ? [REF.attunement, REF.attuned, "saint-class-features/cosmo-mastery"] : []), ...(level >= 19 ? [REF.eighth, REF.arayashiki] : [])]) ctx.modelled.add(item(ref).name);
    if (level >= 7) ctx.modelled.add(item(REF.sixth).name);
    const senses = ignoring(cuts.has("seventh") ? Math.min(level, 14) : level, feats);
    ctx.unmodelled.push({ item: "The Sky", what: "Aries' initiative (the engine reads initiative from the spec); the terrain only in the Saint's own fights, not the baseline's" });
    for (const f of feats) ctx.modelled.add(item(REF.feat(f)).name);
    if (feats.has("twin-cosmo")) ctx.unmodelled.push({ item: "Twin Cosmo", what: "the trigger on an enemy action that would provoke a reaction (only an ally dropping)" });
    if (feats.has("not-by-the-same-attack")) ctx.unmodelled.push({ item: "Not by the Same Attack", what: "Adapt's better degree on a save" });
    if (feats.has("entrust-your-cosmo")) ctx.unmodelled.push({ item: "Entrust Your Cosmo", what: "The Last Gift (dying 3 for one last buff): never chosen" });

    const out = cloth.build.call(cloth, ctx);
    const actions = [...(out.actions ?? [])];

    // Second Cloth Technique (4th): a sister Cloth's Signature one rank lower.
    if (feats.has("second-cloth-technique")) {
        const sister = subclass === "leo" ? CLOTHS.aquarius : CLOTHS.leo;
        actions.push(...techniqueActions({ ...ctx, rank: Math.max(1, ctx.rank - stated(REF.feat("second-cloth-technique"), 1, "one step behind")) }, sister.techniques[0], { id: `second-${sister.id}` }));
    }
    let fists = fistStrikes(ctx, out.fist ?? {});
    if (ctx.extraStrikes) fists = [...fists, ...ctx.extraStrikes(fists)];
    actions.unshift(...fists);
    // The Seventh Sense is the Strikes' alone: melee ones through the spec, the ranged and the Arms' on the action.
    if (senses.strikes.length) for (const a of actions) if (a.kind === "strike" && !a.spellAttack) a.ignoresResistance = [...(a.ignoresResistance ?? []), ...senses.strikes];
    const cfg = {
        level, cloth, feats, forcedSky,
        armorItem: armor.item + E.runes.armorPotency(level),
        shelterFeet: item(REF.shelter).system.rules.find((r) => r.key === "Aura").radius,
        mendsCloth: !!out.mendsCloth, quick: out.quick,
        ...(out.hooks ?? {}),
        ...(cuts.has("star-guard") ? { enemyActionStart: undefined } : {}), noArayashiki: cuts.has("arayashiki"), noSky: cuts.has("sky"),
        ...(cuts.has("quick") ? { quick: undefined } : {}),
    };
    actions.push(...featActions(ctx, cfg));
    const speed = ctx.baseSpeed + (out.speed ?? 0) + (feats.has("speed-of-sound") ? stated(REF.feat("speed-of-sound"), 10, "increases by 10 feet") : 0);
    const skills = { "intimidation-demoralize": ctx.intimidation, intimidation: ctx.intimidation - demoralizeBonus, athletics: E.skillModifier(keyMod, E.primarySkill(level), level) + (out.skills?.athletics ?? 0) };
    return {
        id: seat, name: `Saint (${cloth.name})`, side: "party", level,
        hp: c.hp, ac: c.ac, speed,
        perception: c.perception, saves: c.saves, classDC: c.classDC, spellDC: c.classDC, skills,
        saveAdjustments: E.saveAdjustmentsOf(data, level),
        reactions: [],
        resources: { focus: poolSize(level) },
        ...(senses.spec.length || senses.melee.length ? { ignoresResistance: [...senses.spec, ...senses.melee] } : {}),
        ...(out.saveBonuses ? { saveBonuses: out.saveBonuses } : {}),
        ...(out.iwr ? { iwr: { resistances: {}, weaknesses: {}, immunities: [], ...out.iwr } } : {}),
        sky: forcedSky ?? "rolled",
        actions,
        plugins: [corePlugin(cfg)],
        policy: policy(cfg),
        coverage: { modelled: [...ctx.modelled], unmodelled: [...new Map(ctx.unmodelled.map((u) => [`${u.item}\u0000${u.what}`, u])).values()] },
    };
}
